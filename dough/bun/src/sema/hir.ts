"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiLower,
  kept,
  startsWithText,
} from "../../rust/bytes.ts";
import { orderOf, unreachable } from "../../rust/core.ts";
import { nextPowerOfTwo, rotateLeftU64 } from "../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, at2, positionFrom, with2 } from "../../rust/lists.ts";
import { type Aim, oneOf } from "../../rust/pointers.ts";
import { Records, recordsMade, recordsOver } from "../../rust/records.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Vec, exactCopy, filled, mappedList, partitionPoint, pinned, searchBy, sortPart, vecCopied, vecOf } from "../../rust/vec.ts";
import { bitOf, catchUp, ch, copyOver, ctz64, int, letters, subarray, u64, wrapU64 } from "dough";
import {
  ATOM_NONE,
  EXPR_FLAGS_PARENTHESIZED,
  FileInGrowable,
  FileInInArena,
  KNOWN_default,
  KNOWN_this,
  ListBlock,
  NODE_NONE,
  OF_TEXT_TABLE,
  Part,
  type Shelves,
  atomIsNone,
  atomIsSome,
  containsChar,
  empty,
  equalsNodeData,
  fileInCheckedKind,
  fileInExprFlags,
  fileInExprFlags_Growable,
  fileInSkipTypeAssertions,
  filledIn,
  kindFlags,
  nameIdRow,
  nodeWith,
  scopeIdFrom,
  sharedSortUnstableBy,
  shelves,
} from "../ahead.ts";
import "../bun-alloc/index.ts";
import { atomEq, partsHashOne, refCellVecU32AndBoxU8sDefault, u32Cmp, u32Hash, vecExprFlagsDefault } from "../common/answers.ts";
import type { OfTableIdAndAtomAtom } from "../common/manuals.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref, cowDeref_U8s } from "../model/alloc/borrow.ts";
import "../model/alloc/mimalloc-arena.ts";
import type { HashMap } from "../model/hashbrown/map.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../model/rustc-hash.ts";
import type { IntoIter } from "../model/std/collections/hash/set.ts";
import type { SemaAtom } from "./atom.ts";
import type { Decl, SymbolId, TableId } from "./bind/index.ts";
import type { DiagnosticClass } from "./check/aot/diagnostic-class.ts";
import type { Constant } from "./fold.ts";
import type { TemplatePart } from "./hir/expr-flags.ts";
import type { OtherUse } from "./import-sites/made-requires.ts";
import type { Node, NodeData, Owners, Parents } from "./node.ts";
import type { Session } from "./session.ts";
import type { RowRoom } from "./local.ts";
import { alloc } from "../model/alloc/mimalloc-arena.ts";

/** The number of bits of `FileIn::mentioned`. */
const MENTIONED_BITS: usize = 1 << 14;

const BYTES_USE_0_FOLDED: u32 = mentionBit(letters("use\u0000"));

const DEFAULT_CLASS_TABLE: Inline<Lasting<DiagnosticClass[]>, 9> = [0, 0, 1, 1, 2, 0, 0, 0, 0];

const TAG_TABLE_2: Inline<Lasting<ExprTag[]>, 39> = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  37, 9,
];

const TAG_TABLE_3: Inline<Lasting<StmtTag[]>, 33> = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 17, 2,
];

function copied39U32(x: Lasting<u32[]>): Lasting<u32[]> {
  "use inline";
  return pinned(new Room39U32(x.slice())).all;
}

export function equalsDecoratorOwner(decoratorOwner: DecoratorOwner, decoratorOwner2: DecoratorOwner): boolean {
  switch (decoratorOwner.kind) {
    case DecoratorOwnerKind.Class:
      return decoratorOwner2.kind === DecoratorOwnerKind.Class && decoratorOwner.value === decoratorOwner2.value;
    case DecoratorOwnerKind.Member:
      return decoratorOwner2.kind === DecoratorOwnerKind.Member && decoratorOwner.value === decoratorOwner2.value;
    case DecoratorOwnerKind.Param:
      return decoratorOwner2.kind === DecoratorOwnerKind.Param && decoratorOwner.value === decoratorOwner2.value;
  }
}

export function equalsJsDocTypeOwner(jsDocTypeOwner: JsDocTypeOwner, jsDocTypeOwner2: JsDocTypeOwner): boolean {
  switch (jsDocTypeOwner.kind) {
    case JsDocTypeOwnerKind.Fn:
      return jsDocTypeOwner2.kind === JsDocTypeOwnerKind.Fn && jsDocTypeOwner.value === jsDocTypeOwner2.value;
    case JsDocTypeOwnerKind.Prop:
      return jsDocTypeOwner2.kind === JsDocTypeOwnerKind.Prop && jsDocTypeOwner.value === jsDocTypeOwner2.value;
    case JsDocTypeOwnerKind.Assign:
      return jsDocTypeOwner2.kind === JsDocTypeOwnerKind.Assign && jsDocTypeOwner.value === jsDocTypeOwner2.value;
    case JsDocTypeOwnerKind.Export:
      return jsDocTypeOwner2.kind === JsDocTypeOwnerKind.Export && jsDocTypeOwner.value === jsDocTypeOwner2.value;
  }
}

export function equalsModifierKind(modifierKind: ModifierKind, modifierKind2: ModifierKind): boolean {
  switch (modifierKind.kind) {
    case ModifierKindTag.Keyword:
      return modifierKind2.kind === ModifierKindTag.Keyword && modifierKind.value === modifierKind2.value;
    case ModifierKindTag.Decorator:
      return modifierKind2.kind === ModifierKindTag.Decorator && modifierKind.value === modifierKind2.value;
  }
}

export function equalsNodeOrName(nodeOrName: NodeOrName, nodeOrName2: NodeOrName): boolean {
  switch (nodeOrName.kind) {
    case NodeOrNameKind.None:
      return nodeOrName2.kind === NodeOrNameKind.None;
    case NodeOrNameKind.Node:
      return nodeOrName2.kind === NodeOrNameKind.Node && equalsNodeData(nodeOrName.value, nodeOrName2.value);
    case NodeOrNameKind.Name:
      return nodeOrName2.kind === NodeOrNameKind.Name && nodeOrName.value === nodeOrName2.value;
  }
}

export function equalsPropKey(propKey: PropKey, propKey2: PropKey): boolean {
  switch (propKey.kind) {
    case PropKeyKind.None:
      return propKey2.kind === PropKeyKind.None;
    case PropKeyKind.Name:
      return propKey2.kind === PropKeyKind.Name && propKey.value === propKey2.value;
    case PropKeyKind.Private:
      return propKey2.kind === PropKeyKind.Private && propKey.value === propKey2.value;
    case PropKeyKind.Computed:
      return propKey2.kind === PropKeyKind.Computed && propKey.value === propKey2.value;
  }
}

function filled39U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room39U32(new Array<u32>(39).fill(x))).all;
}

export function getNameOfExprKind(exprKind: ExprKind): u32 {
  switch (exprKind.kind) {
    case ExprKindTag.Dot:
      return exprKind.name;
    default:
      unreachable();
  }
}

export function getObjOfExprKind(exprKind: ExprKind): u32 {
  switch (exprKind.kind) {
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
      return exprKind.obj;
    default:
      unreachable();
  }
}

export function getOpOfExprKind(exprKind: ExprKind): BinOp {
  switch (exprKind.kind) {
    case ExprKindTag.Binary:
      return exprKind.op;
    default:
      unreachable();
  }
}

export function getOpOfExprKind_2(exprKind: ExprKind): u8 {
  switch (exprKind.kind) {
    case ExprKindTag.Assign:
      return exprKind.op;
    default:
      unreachable();
  }
}

export function getOperandOfExprKind(exprKind: ExprKind): u32 {
  switch (exprKind.kind) {
    case ExprKindTag.Unary:
      return exprKind.operand;
    default:
      unreachable();
  }
}

export function getRightOfExprKind(exprKind: ExprKind): u32 {
  switch (exprKind.kind) {
    case ExprKindTag.Binary:
      return exprKind.right;
    default:
      unreachable();
  }
}

export function getTargetOfExprKind(exprKind: ExprKind): u32 {
  switch (exprKind.kind) {
    case ExprKindTag.Assign:
      return exprKind.target;
    default:
      unreachable();
  }
}

export function getValueOfExprKind(exprKind: ExprKind): u32 {
  switch (exprKind.kind) {
    case ExprKindTag.Ident:
    case ExprKindTag.PrivateIdentifier:
    case ExprKindTag.Number:
    case ExprKindTag.String:
    case ExprKindTag.BigInt:
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.Fn:
    case ExprKindTag.Class:
    case ExprKindTag.Call:
    case ExprKindTag.New:
    case ExprKindTag.Assign:
    case ExprKindTag.Spread:
    case ExprKindTag.Await:
    case ExprKindTag.Yield:
    case ExprKindTag.AsConst:
    case ExprKindTag.NonNull:
    case ExprKindTag.Jsx:
    case ExprKindTag.NewTarget:
    case ExprKindTag.JsxText:
      return exprKind.value;
    default:
      unreachable();
  }
}

export function getValueOfModifierKind(modifierKind: ModifierKind): u32 {
  switch (modifierKind.kind) {
    case ModifierKindTag.Keyword:
    case ModifierKindTag.Decorator:
      return modifierKind.value;
  }
}

export function getValueOfModuleName(moduleName: ModuleName): u32 {
  switch (moduleName.kind) {
    case ModuleNameKind.Ident:
    case ModuleNameKind.String:
      return moduleName.value;
    default:
      unreachable();
  }
}

export function getValueOfPatKind(patKind: PatKind): u32 {
  switch (patKind.kind) {
    case PatKindTag.Ident:
      return patKind.value;
    default:
      unreachable();
  }
}

export function getValueOfPropKey(propKey: PropKey): u32 {
  switch (propKey.kind) {
    case PropKeyKind.Name:
    case PropKeyKind.Private:
    case PropKeyKind.Computed:
      return propKey.value;
    default:
      unreachable();
  }
}

function propKeyEq(self: PropKey, other: PropKey): boolean {
  return equalsPropKey(self, other);
}

export function resolutionModeEq(self: ResolutionMode, other: ResolutionMode): boolean {
  return self === other;
}

export function withBodyOfStmtKind(stmtKind: StmtKind, value: u32): StmtKind {
  switch (stmtKind.kind) {
    case StmtKindTag.For:
      return { kind: StmtKindTag.For, init: stmtKind.init, test: stmtKind.test, update: stmtKind.update, body: value };
    case StmtKindTag.ForIn:
      return { kind: StmtKindTag.ForIn, left: stmtKind.left, expr: stmtKind.expr, body: value };
    case StmtKindTag.ForOf:
      return { kind: StmtKindTag.ForOf, left: stmtKind.left, expr: stmtKind.expr, body: value, isAwait: stmtKind.isAwait };
    case StmtKindTag.While:
      return { kind: StmtKindTag.While, test: stmtKind.test, body: value };
    case StmtKindTag.DoWhile:
      return { kind: StmtKindTag.DoWhile, body: value, test: stmtKind.test };
    case StmtKindTag.Labeled:
      return { kind: StmtKindTag.Labeled, label: stmtKind.label, body: value };
    case StmtKindTag.With:
      return { kind: StmtKindTag.With, object: stmtKind.object, body: value };
    default:
      unreachable();
  }
}

export function withNameOfExprKind(exprKind: ExprKind, value: u32): ExprKind {
  switch (exprKind.kind) {
    case ExprKindTag.Dot:
      return { kind: ExprKindTag.Dot, obj: exprKind.obj, name: value, chain: exprKind.chain, nameBeforeEnd: exprKind.nameBeforeEnd };
    default:
      unreachable();
  }
}

export function fileInStatementImportAttributes(self: Pinned<FileInInArena>, stmt: StmtId): ExprId {
  const stmtKind = stmt < self.stmts.length ? self.stmts[stmt].kind : null;
  if (stmtKind !== null && stmtKind.kind === StmtKindTag.Import) {
    const import_ = stmtKind.value;
    return self.imports[import_].attributes;
  }
  if (stmtKind !== null && stmtKind.kind === StmtKindTag.ExportNamed) {
    const export_ = stmtKind.value;
    return self.exports[export_].attributes;
  }
  if (stmtKind !== null && stmtKind.kind === StmtKindTag.ExportStar) {
    const attributes = self.exportStarAttributes;
    const all: Lasting<[u32, u32][]> = attributes !== null ? attributes.all() : [];
    const found = searchBy(all, x => u32Cmp(x[0], stmt));
    return !(found instanceof ThrownUsize) ? (attributes !== null ? attributes.all() : [])[found][1] : EXPR_ID_NONE;
  }
  return EXPR_ID_NONE;
}

/** Modifiers, for every kind of node that can have them. */
export type Flags = u32;

export function fileInImportAttribute(self: Pinned<FileInInArena>, attributes: ExprId, key: SemaAtom): SemaAtom | null {
  const value = fileInImportAttributeValue(self, attributes, key);
  if (value === null) return null;
  if (value >= self.exprs.length) return null;
  const kind = self.exprs[value].kind;
  if (kind.kind === ExprKindTag.String) return kind.value;
  return null;
}

/** True if `attributes` is written out with plain names, and has one string under `key`. */
export function fileInIsImportAttributeSettled(self: Pinned<FileInInArena>, attributes: ExprId, key: SemaAtom): boolean {
  if (attributes >= self.exprs.length) return false;
  const kind = self.exprs[attributes].kind;
  if (kind.kind !== ExprKindTag.Object) return false;
  let found: usize = 0;
  const end = (kind.value.start + kind.value.len) >>> 0;
  for (let i = kind.value.start; i < end; i++) {
    const prop = self.props[i];
    if (prop.kind !== PropKind.Init || prop.key.kind !== PropKeyKind.Name) return false;
    if (prop.key.value !== key) continue;
    if (self.exprs[prop.value].kind.kind !== ExprKindTag.String) return false;
    found++;
  }
  return found === 1;
}

export function fileInImportAttributeValue(self: Pinned<FileInInArena>, attributes: ExprId, key: SemaAtom): ExprId | null {
  if (attributes >= self.exprs.length) return null;
  const kind = self.exprs[attributes].kind;
  if (kind.kind !== ExprKindTag.Object) return null;
  const props = kind.value;
  let found: ExprId | null = null;
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const prop = self.props[scopeIdFrom(i)];
    const { kind: x, key: x2 } = prop;
    if (x === PropKind.Init && x2.kind === PropKeyKind.Name && x2.value === key) {
      found = prop.value;
    } else if (x === PropKind.Spread || x2.kind === PropKeyKind.Computed) {
      found = null;
    } else if (x2.kind === PropKeyKind.Name) {
      const name = x2.value;
      if (name === key) found = null as u32 | null;
    }
  }
  return found;
}

export function aliasIdCmp(self: AliasId, other: AliasId): int {
  return orderOf(self, other);
}

export function callIdCmp(self: CallId, other: CallId): int {
  return orderOf(self, other);
}

export function classIdCmp(self: ClassId, other: ClassId): int {
  return orderOf(self, other);
}

export function enumIdCmp(self: EnumId, other: EnumId): int {
  return orderOf(self, other);
}

export function enumMemberIdCmp(self: EnumMemberId, other: EnumMemberId): int {
  return orderOf(self, other);
}

export function exportIdCmp(self: ExportId, other: ExportId): int {
  return orderOf(self, other);
}

export function exportSpecIdCmp(self: ExportSpecId, other: ExportSpecId): int {
  return orderOf(self, other);
}

export function exprIdCmp(self: ExprId, other: ExprId): int {
  return orderOf(self, other);
}

export function exprIdHash2<U extends { writeU32(i: u32): void }>(self: ExprId, state: U): void {
  state.writeU32(self);
}

export function fnIdCmp(self: FnId, other: FnId): int {
  return orderOf(self, other);
}

export function importEqualsIdCmp(self: ImportEqualsId, other: ImportEqualsId): int {
  return orderOf(self, other);
}

export function importIdCmp(self: ImportId, other: ImportId): int {
  return orderOf(self, other);
}

export function importSpecIdCmp(self: ImportSpecId, other: ImportSpecId): int {
  return orderOf(self, other);
}

export function interfaceIdCmp(self: InterfaceId, other: InterfaceId): int {
  return orderOf(self, other);
}

export function memberIdCmp(self: MemberId, other: MemberId): int {
  return orderOf(self, other);
}

export function moduleIdCmp(self: ModuleId, other: ModuleId): int {
  return orderOf(self, other);
}

export function paramIdCmp(self: ParamId, other: ParamId): int {
  return orderOf(self, other);
}

export function patIdCmp(self: PatId, other: PatId): int {
  return orderOf(self, other);
}

export function propIdCmp(self: PropId, other: PropId): int {
  return orderOf(self, other);
}

export function stmtIdCmp(self: StmtId, other: StmtId): int {
  return orderOf(self, other);
}

export function typeNodeIdCmp(self: TypeNodeId, other: TypeNodeId): int {
  return orderOf(self, other);
}

export function typeParamIdCmp(self: TypeParamId, other: TypeParamId): int {
  return orderOf(self, other);
}

export type AliasId = u32;

export type CallId = u32;

export type CaseId = u32;

export type ClassId = u32;

export type EnumId = u32;

export type EnumMemberId = u32;

export type ExportId = u32;

export type ExportSpecId = u32;

export type ExprId = u32;

export type FnId = u32;

export type ImportEqualsId = u32;

export type ImportId = u32;

export type ImportSpecId = u32;

export type InterfaceId = u32;

export type JsxId = u32;

export type MappedId = u32;

export type MemberId = u32;

export type ModifierId = u32;

export type ModuleId = u32;

export type NameId = u32;

export type ParamId = u32;

export type ParenId = u32;

export type PatElemId = u32;

export type PatId = u32;

export type PatPropId = u32;

export type PropId = u32;

export type StmtId = u32;

export type TupleElemId = u32;

export type TypeNodeId = u32;

export type TypeParamId = u32;

export type VarDeclId = u32;

export const CLASS_ID_NONE: ClassId = 0xffffffff;

export const ENUM_ID_NONE: EnumId = 0xffffffff;

export const EXPR_ID_NONE: ExprId = 0xffffffff;

export const FN_ID_NONE: FnId = 0xffffffff;

export const MEMBER_ID_NONE: MemberId = 0xffffffff;

export const MODULE_ID_NONE: ModuleId = 0xffffffff;

export const PARAM_ID_NONE: ParamId = 0xffffffff;

export const PAT_ID_NONE: PatId = 0xffffffff;

export const PROP_ID_NONE: PropId = 0xffffffff;

export const STMT_ID_NONE: StmtId = 0xffffffff;

export const TYPE_NODE_ID_NONE: TypeNodeId = 0xffffffff;

export const VAR_DECL_ID_NONE: VarDeclId = 0xffffffff;

export function caseIdIsNone(self: CaseId): boolean {
  return self === 0xffffffff;
}

export function classIdIsNone(self: ClassId): boolean {
  return self === 0xffffffff;
}

function enumIdIsNone(self: EnumId): boolean {
  return self === 0xffffffff;
}

export function enumMemberIdIsNone(self: EnumMemberId): boolean {
  return self === 0xffffffff;
}

export function exportSpecIdIsNone(self: ExportSpecId): boolean {
  return self === 0xffffffff;
}

export function exprIdIsNone(self: ExprId): boolean {
  return self === 0xffffffff;
}

export function fnIdIsNone(self: FnId): boolean {
  return self === 0xffffffff;
}

export function importSpecIdIsNone(self: ImportSpecId): boolean {
  return self === 0xffffffff;
}

export function memberIdIsNone(self: MemberId): boolean {
  return self === 0xffffffff;
}

export function modifierIdIsNone(self: ModifierId): boolean {
  return self === 0xffffffff;
}

export function moduleIdIsNone(self: ModuleId): boolean {
  return self === 0xffffffff;
}

export function nameIdIsNone(self: NameId): boolean {
  return self === 0xffffffff;
}

export function paramIdIsNone(self: ParamId): boolean {
  return self === 0xffffffff;
}

export function parenIdIsNone(self: ParenId): boolean {
  return self === 0xffffffff;
}

export function patElemIdIsNone(self: PatElemId): boolean {
  return self === 0xffffffff;
}

export function patIdIsNone(self: PatId): boolean {
  return self === 0xffffffff;
}

export function patPropIdIsNone(self: PatPropId): boolean {
  return self === 0xffffffff;
}

export function propIdIsNone(self: PropId): boolean {
  return self === 0xffffffff;
}

export function stmtIdIsNone(self: StmtId): boolean {
  return self === 0xffffffff;
}

export function tupleElemIdIsNone(self: TupleElemId): boolean {
  return self === 0xffffffff;
}

export function typeNodeIdIsNone(self: TypeNodeId): boolean {
  return self === 0xffffffff;
}

export function typeParamIdIsNone(self: TypeParamId): boolean {
  return self === 0xffffffff;
}

export function varDeclIdIsNone(self: VarDeclId): boolean {
  return self === 0xffffffff;
}

export function classIdIsSome(self: ClassId): boolean {
  return self !== 0xffffffff;
}

export function enumIdIsSome(self: EnumId): boolean {
  return self !== 0xffffffff;
}

export function exprIdIsSome(self: ExprId): boolean {
  return self !== 0xffffffff;
}

export function fnIdIsSome(self: FnId): boolean {
  return self !== 0xffffffff;
}

export function memberIdIsSome(self: MemberId): boolean {
  return self !== 0xffffffff;
}

export function moduleIdIsSome(self: ModuleId): boolean {
  return self !== 0xffffffff;
}

export function paramIdIsSome(self: ParamId): boolean {
  return self !== 0xffffffff;
}

export function patIdIsSome(self: PatId): boolean {
  return self !== 0xffffffff;
}

export function propIdIsSome(self: PropId): boolean {
  return self !== 0xffffffff;
}

export function stmtIdIsSome(self: StmtId): boolean {
  return self !== 0xffffffff;
}

export function typeNodeIdIsSome(self: TypeNodeId): boolean {
  return self !== 0xffffffff;
}

export function varDeclIdIsSome(self: VarDeclId): boolean {
  return self !== 0xffffffff;
}

export function classIdSome(self: ClassId): ClassId | null {
  "use inline";
  if (classIdIsNone(self)) return null;
  return self;
}

export function enumIdSome(self: EnumId): EnumId | null {
  "use inline";
  if (enumIdIsNone(self)) return null;
  return self;
}

export function exprIdSome(self: ExprId): ExprId | null {
  "use inline";
  if (exprIdIsNone(self)) return null;
  return self;
}

export function fnIdSome(self: FnId): FnId | null {
  "use inline";
  if (fnIdIsNone(self)) return null;
  return self;
}

export function paramIdSome(self: ParamId): ParamId | null {
  "use inline";
  if (paramIdIsNone(self)) return null;
  return self;
}

export function patIdSome(self: PatId): PatId | null {
  "use inline";
  if (patIdIsNone(self)) return null;
  return self;
}

export function stmtIdSome(self: StmtId): StmtId | null {
  "use inline";
  if (stmtIdIsNone(self)) return null;
  return self;
}

export function typeNodeIdSome(self: TypeNodeId): TypeNodeId | null {
  "use inline";
  if (typeNodeIdIsNone(self)) return null;
  return self;
}

export function varDeclIdSome(self: VarDeclId): VarDeclId | null {
  "use inline";
  if (varDeclIdIsNone(self)) return null;
  return self;
}

export function caseIdFrom(v: u32): CaseId {
  return v;
}

export function enumMemberIdFrom(v: u32): EnumMemberId {
  return v;
}

export function exportSpecIdFrom(v: u32): ExportSpecId {
  return v;
}

export function exprIdFrom(v: u32): ExprId {
  return v;
}

export function importSpecIdFrom(v: u32): ImportSpecId {
  return v;
}

export function memberIdFrom(v: u32): MemberId {
  return v;
}

export function modifierIdFrom(v: u32): ModifierId {
  return v;
}

export function nameIdFrom(v: u32): NameId {
  return v;
}

export function paramIdFrom(v: u32): ParamId {
  return v;
}

export function patElemIdFrom(v: u32): PatElemId {
  return v;
}

export function patPropIdFrom(v: u32): PatPropId {
  return v;
}

export function propIdFrom(v: u32): PropId {
  return v;
}

export function stmtIdFrom(v: u32): StmtId {
  return v;
}

export function tupleElemIdFrom(v: u32): TupleElemId {
  return v;
}

export function typeNodeIdFrom(v: u32): TypeNodeId {
  return v;
}

export function typeParamIdFrom(v: u32): TypeParamId {
  return v;
}

export function varDeclIdFrom(v: u32): VarDeclId {
  return v;
}

export function fileInFindNameOfLoadedImport(self: Pinned<FileInInArena>, name: SemaAtom): [SemaAtom, SemaAtom] | null {
  let left = self.imports;
  let found: [u32, u32] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (!atomIsSome(item.loadedAs)) continue;
    const f = (it: Import): [SemaAtom, SemaAtom] | null => {
      const from = it.named.start;
      const end = (it.named.start + it.named.len) >>> 0;
      const vec: Pinned<Vec<ImportSpecId>> = new Vec<u32>();
      vec.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) vec.push(scopeIdFrom(i));
      let left = vec.all();
      let key: SemaAtom;
      if (it.default_ === name) {
        key = KNOWN_default;
      } else if (it.namespace === name) {
        key = ATOM_NONE;
      } else {
        let importSpec: ImportSpec | null = null;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const item = left2[0];
          const importSpec2 = self.importSpecs[item];
          if (importSpec2.local === name) {
            importSpec = importSpec2;
            break;
          }
        }
        if (importSpec === null) return null;
        key = importSpec.imported;
      }
      return [it.loadedAs, key];
    };
    const atom = f(item);
    if (atom !== null) {
      found = atom;
      break;
    }
  }
  return found;
}

export function fileInHasTopLevelAwait(self: Pinned<FileInInArena>): boolean {
  return (self.rareSyntax & TOP_LEVEL_AWAIT) !== 0;
}

export function fileInIsExportDeclaration(self: FileInGrowable, stmt: StmtId): boolean {
  if (stmt >= self.stmts.length) return false;
  const statement = self.stmts.room[stmt];
  const kind = statement.kind;
  let flags: Flags;
  switch (kind.kind) {
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
    case StmtKindTag.ExportDefault:
    case StmtKindTag.ExportAsNamespace:
      return true;
    case StmtKindTag.Var:
      flags = fileInModifiersToFlags_Growable(self, fileInStmtModifiers_Growable(self, stmt));
      break;
    case StmtKindTag.Fn: {
      const x = kind.value;
      flags = self.fns.room[x].flags;
      break;
    }
    case StmtKindTag.Class: {
      const x = kind.value;
      flags = self.classes.room[x].flags;
      break;
    }
    case StmtKindTag.Interface: {
      const x = kind.value;
      flags = self.interfaces.room[x].flags;
      break;
    }
    case StmtKindTag.TypeAlias: {
      const x = kind.value;
      flags = self.aliases.room[x].flags;
      break;
    }
    case StmtKindTag.Enum: {
      const x = kind.value;
      flags = self.enums.room[x].flags;
      break;
    }
    case StmtKindTag.Module: {
      const x = kind.value;
      flags = self.modules.room[x].flags;
      break;
    }
    case StmtKindTag.ImportEquals: {
      const x = kind.value;
      flags = self.importEquals.room[x].flags;
      break;
    }
    default:
      flags = 0;
  }
  return (flags & FLAGS_EXPORT) !== 0;
}

export function fileInIsExportDeclaration_InArena(self: Pinned<FileInInArena>, stmt: StmtId): boolean {
  if (stmt >= self.stmts.length) return false;
  const statement = self.stmts[stmt];
  const kind = statement.kind;
  let flags: Flags;
  switch (kind.kind) {
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
    case StmtKindTag.ExportDefault:
    case StmtKindTag.ExportAsNamespace:
      return true;
    case StmtKindTag.Var:
      flags = fileInModifiersToFlags(self, fileInStmtModifiers(self, stmt));
      break;
    case StmtKindTag.Fn: {
      const x = kind.value;
      flags = self.fns[x].flags;
      break;
    }
    case StmtKindTag.Class: {
      const x = kind.value;
      flags = self.classes[x].flags;
      break;
    }
    case StmtKindTag.Interface: {
      const x = kind.value;
      flags = self.interfaces[x].flags;
      break;
    }
    case StmtKindTag.TypeAlias: {
      const x = kind.value;
      flags = self.aliases[x].flags;
      break;
    }
    case StmtKindTag.Enum: {
      const x = kind.value;
      const list = self.enums;
      flags = (list !== null ? list.all() : [])[x].flags;
      break;
    }
    case StmtKindTag.Module: {
      const x = kind.value;
      const list = self.modules;
      flags = (list !== null ? list.all() : [])[x].flags;
      break;
    }
    case StmtKindTag.ImportEquals: {
      const x = kind.value;
      const list = self.importEquals;
      flags = (list !== null ? list.all() : [])[x].flags;
      break;
    }
    default:
      flags = 0;
  }
  return (flags & FLAGS_EXPORT) !== 0;
}

export function atomFrom(v: u32): SemaAtom {
  return v;
}

/** `core.TextRange`, the `Loc` of a node. */
export class TextRange implements Value {
  constructor(
    /** `node.Pos()`: the end of the token before the node. */
    readonly pos: u32,
    /** `node.End()`: the end of the node's last token. */
    readonly end: u32,
  ) {}

  withEnd(value: u32): TextRange {
    "use inline";
    return new TextRange(this.pos, value);
  }

  equals(textRange: TextRange): boolean {
    return this.pos === textRange.pos && this.end === textRange.end;
  }

  static default(): TextRange {
    return new TextRange(0, 0);
  }
}

export function fileInIsTypeOnlyImport_Growable(self: FileInGrowable, import_: ImportId): boolean {
  const import2 = self.imports.room[import_];
  if (import2.typeOnly) return true;
  if (!(atomIsNone(import2.default_) && atomIsNone(import2.namespace) && !import2.named.isEmpty())) return false;
  const from = import2.named.start;
  const end = (import2.named.start + import2.named.len) >>> 0;
  return allFrom(from, end, i => self.importSpecs.room[scopeIdFrom(i)].typeOnly);
}

export function fileInIsTypeOnlyImport(self: Pinned<FileInInArena>, import_: ImportId): boolean {
  const import2 = self.imports[import_];
  if (import2.typeOnly) return true;
  if (!(atomIsNone(import2.default_) && atomIsNone(import2.namespace) && !import2.named.isEmpty())) return false;
  const from = import2.named.start;
  const end = (import2.named.start + import2.named.len) >>> 0;
  return allFrom(from, end, i => self.importSpecs[scopeIdFrom(i)].typeOnly);
}

/** A list of ids that aren't contiguous, stored as a range of `File.ids`. */
export class IdList<T_> implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
  ) {}

  static default(): IdList<ExprId> {
    return EMPTY_ID_LIST;
  }

  static default_2(): IdList<StmtId> {
    return EMPTY_ID_LIST;
  }

  static defaultTypeNodeId(): IdList<TypeNodeId> {
    return EMPTY_ID_LIST;
  }

  static new<T_>(start: u32, len: u32): IdList<T_> {
    return new IdList<T_>(start, len);
  }

  isEmpty(): boolean {
    return this.len === 0;
  }

  range(): [usize, usize] {
    return [this.start, this.start + this.len];
  }
}

export function fileInIsTypeOnlyExport_Growable(self: FileInGrowable, export_: ExportId): boolean {
  const export2 = self.exports.room[export_];
  if (export2.typeOnly) return true;
  if (!!export2.items.isEmpty()) return false;
  const from = export2.items.start;
  const end = (export2.items.start + export2.items.len) >>> 0;
  return allFrom(from, end, i => self.exportSpecs.room[scopeIdFrom(i)].typeOnly);
}

export function fileInIsTypeOnlyExport(self: Pinned<FileInInArena>, export_: ExportId): boolean {
  const export2 = self.exports[export_];
  if (export2.typeOnly) return true;
  if (!!export2.items.isEmpty()) return false;
  const from = export2.items.start;
  const end = (export2.items.start + export2.items.len) >>> 0;
  return allFrom(from, end, i => self.exportSpecs[scopeIdFrom(i)].typeOnly);
}

/** A contiguous range of nodes in their vector. */
export class Span<T_ extends number> implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
  ) {}

  static default(): Span<ModifierId> {
    return EMPTY_SPAN;
  }

  static default_2(): Span<ParamId> {
    return EMPTY_SPAN;
  }

  static defaultPropId(): Span<PropId> {
    return EMPTY_SPAN;
  }

  static defaultTypeParamId(): Span<TypeParamId> {
    return EMPTY_SPAN;
  }

  eq(other: Span<T_>): boolean {
    "use inline";
    return this.start === other.start && this.len === other.len;
  }

  static new<T_ extends number>(start: u32, len: u32): Span<T_> {
    return new Span<T_>(start, len);
  }

  isEmpty(): boolean {
    return this.len === 0;
  }

  range(): [usize, usize] {
    return [this.start, this.start + this.len];
  }

  at(this: Span<u32>, i: usize): u32 {
    "use inline";
    return scopeIdFrom((this.start + (i >>> 0)) >>> 0);
  }

  /** The `i` for which `at(i)` is the id with this `idx()`. */
  positionOf(idx: usize): usize | null {
    "use inline";
    const range = this.range();
    return idx >= range[0] && idx < range[1] ? idx - this.start : null;
  }

  /** `EntityName`: the single name, or the `QualifiedName` that ends with the last name. */
  toNode(this: Span<NameId>, file: Pinned<FileInInArena>): Node {
    const fromStart = this.start;
    const end = (this.start + this.len) >>> 0;
    let last: u32 | null = null;
    for (let i = end - 1; i >= fromStart; i--) {
      last = nameIdFrom(i);
      break;
    }
    if (last !== null && this.len > 1) return nodeWith(nameIdRow(last, file), Part.Qualified);
    if (last !== null) return nameIdRow(last, file);
    return NODE_NONE;
  }
}

export const EMPTY_SPAN: Span<u32> = new Span<u32>(0, 0);

export const EMPTY_ID_LIST: IdList<u32> = new IdList<u32>(0, 0);

/** Index into `File.ids` of a `Cond`'s two branches, which are adjacent. Read them with `FileIn::branches`. */
export type BranchesAt = u32;

/** The two branches of `test ? yes : no`. */
export class Branches implements Value {
  constructor(
    readonly yes: ExprId,
    readonly no: ExprId,
  ) {}
}

/** `ids` must be the file's `File.ids`. */
export function branchesAtOf(self: BranchesAt, ids: Lasting<u32[]>): Branches {
  return new Branches(ids[self], ids[self + 1]);
}

export function listAtIsEmpty(self: u32): boolean {
  return self === 0xffffffff;
}

/** `ids` must be the file's `File.ids`. */
export function listAtOf(self: u32, ids: Lasting<u32[]>): IdList<TypeNodeId> {
  "use inline";
  if (listAtIsEmpty(self)) return EMPTY_ID_LIST;
  return IdList.new(ids[self], ids[self + 1]);
}

/** Moves the elements of `list` to `arena`. */
export function arenaFewFromIterIn<U>(list: Lasting<U[]>): Pinned<Vec<U>> | null {
  if (list.length === 0) return null;
  return vecOf(exactCopy(list));
}

/** Moves the elements of `list` to `arena`. */
export function arenaFewFromIterIn_ImportedNameHashSetIntoIterImportedName(
  list: Pinned<IntoIter<ImportedName>>,
): Pinned<Vec<ImportedName>> | null {
  return null;
}

export function arenaFewMapSortedIn<U, V>(entries: Lasting<[U, V][]>, cmp: (bindDecl: U, other: U) => int): Pinned<Vec<[U, V]>> | null {
  const sorted = arenaFewFromIterIn(entries);
  if (sorted !== null) sharedSortUnstableBy<[U, V]>(sorted.all(), (a, b) => cmp(a[0], b[0]));
  return sorted;
}

export function arenaFewMapGet<K_, V>(self: Pinned<Vec<[K_, V]>> | null, key: K_, cmp: (bindDecl: K_, other: K_) => int): V | null {
  "use inline";
  if ((self !== null ? self.all() : []).length === 0) return null;
  return arenaFewMapFind<K_, V>(self, key, cmp);
}

function arenaFewMapFind<K_, V>(self: Pinned<Vec<[K_, V]>> | null, key: K_, cmp: (bindDecl: K_, other: K_) => int): V | null {
  const all: Lasting<[K_, V][]> = self !== null ? self.all() : [];
  const at = searchBy(all, entry => cmp(entry[0], key));
  if (!!(at instanceof ThrownUsize)) return null;
  return (self !== null ? self.all() : [])[at][1];
}

export function arenaFewMapContainsKey(self: Pinned<Vec<[ExprId, ClassId]>> | null, key: ExprId): boolean {
  "use inline";
  return arenaFewMapGet<ExprId, ClassId>(self, key, u32Cmp) !== null;
}

/** `containsKey`, under the name a set uses. */
export function arenaFewMapContains(self: Pinned<Vec<[TypeNodeId, true]>> | null, key: TypeNodeId): boolean {
  "use inline";
  return arenaFewMapGet<TypeNodeId, true>(self, key, u32Cmp) !== null;
}

/** A map that nothing writes to. It either owns its arena block or belongs to a file that several programs share. */
export const enum FixedMapKind {
  Arena,
  Shared,
}
export type FixedMap =
  | { readonly kind: FixedMapKind.Arena; readonly value: Pinned<HashMap<[TableId, SemaAtom], u32, typeof OfTableIdAndAtomAtom>> }
  | { readonly kind: FixedMapKind.Shared; readonly value: Pinned<HashMap<[TableId, SemaAtom], u32, typeof OfTableIdAndAtomAtom>> };

export const FLAGS_ABSTRACT: Flags = 1 << 3;

export const FLAGS_ACCESSOR: Flags = 1 << 13;

/** `declare`, or inside a `declare` declaration, or in a declaration file. */
export const FLAGS_AMBIENT: Flags = 1 << 2;

export const FLAGS_ASYNC: Flags = 1 << 4;

/**
 * A namespace that's synthesized from a JSDoc tag of a class element. In tsgo it's an element of that class
 * (`parseListIndex`). Here it's a statement before the class.
 */
export const FLAGS_CLASS_ELEMENT: Flags = 1 << 27;

/** A member whose name is in brackets. */
export const FLAGS_COMPUTED_NAME: Flags = 1 << 26;

/** `const enum`, `<const T>`. */
export const FLAGS_CONST: Flags = 1 << 14;

export const FLAGS_DEFAULT: Flags = 1 << 1;

/** `x!: T` */
export const FLAGS_DEFINITE: Flags = 1 << 16;

export const FLAGS_EXPORT: Flags = 1 << 0;

export const FLAGS_GENERATOR: Flags = 1 << 5;

export const FLAGS_IN: Flags = 1 << 18;

/** A member whose name is a string or numeric literal: `"a": T`, `0: T`. */
export const FLAGS_LITERAL_NAME: Flags = 1 << 21;

/**
 * A function whose `{` is missing. tsgo gives it a zero-width block (`NodeIsMissing(body)`, but `body !=
 * nil`). Here `body` is `None`, it returns `any` and isn't an implementation, yet no missing implementation is
 * reported (2391, 2390).
 */
export const FLAGS_MISSING_BODY: Flags = 1 << 24;

export const FLAGS_OPTIONAL: Flags = 1 << 8;

export const FLAGS_OUT: Flags = 1 << 19;

export const FLAGS_OVERRIDE: Flags = 1 << 12;

/** A parameter that also declares a property of the class. */
export const FLAGS_PARAMETER_PROPERTY: Flags = 1 << 20;

export const FLAGS_PRIVATE: Flags = 1 << 9;

export const FLAGS_PROTECTED: Flags = 1 << 10;

export const FLAGS_PUBLIC: Flags = 1 << 11;

export const FLAGS_READONLY: Flags = 1 << 7;

/**
 * `NodeFlagsReparsed`: a declaration, or the `?` of a parameter, that's synthesized from a JSDoc tag in
 * JavaScript.
 */
export const FLAGS_REPARSED: Flags = 1 << 25;

/** A function whose parameters and body a build has written in place of the program's: the output of the React Compiler. */
export const FLAGS_REPLACED_BODY: Flags = 1 << 28;

export const FLAGS_REST: Flags = 1 << 15;

export const FLAGS_STATIC: Flags = 1 << 6;

/** A member whose name is a string literal: `"0": T`, `["0"]: T`. */
export const FLAGS_STRING_NAME: Flags = 1 << 23;

export const FLAGS_TYPE_ONLY: Flags = 1 << 17;

export function fixedDefault(): Bytes {
  return OF_TEXT_TABLE;
}

const LIST_BLOCK_ALIGNMENT: usize = 16;

export function vecIdAt<T_>(self: Pinned<Vec<T_>>, index: usize): T_ | null {
  return index < self.length ? self.room[index] : null;
}

/**
 * A fixed-size list of ids. Ids are stored as `u16` if all of them fit, which is the case in nearly every file, and as
 * `u32` otherwise.
 */
export class Narrow<T_ extends number> implements Value {
  constructor(
    /** Each id plus one, so `NONE` is 0. Empty if some id doesn't fit. */
    public short: Lasting<u16[]>,
    /** Empty if `short` is used. */
    public long: Lasting<T_[]>,
  ) {}

  moved(): Narrow<T_> {
    return new Narrow<T_>(this.short, this.long);
  }

  become(this: Pinned<Narrow<T_>>, other: Narrow<T_>): void {
    this.short = other.short;
    this.long = other.long;
  }

  static default<T_ extends number>(): Narrow<T_> {
    return new Narrow<T_>([], []);
  }

  idAt(this: Pinned<Narrow<u32>>, index: usize): u32 | null {
    "use inline";
    if (index < this.short.length) {
      const id = this.short[index];
      return scopeIdFrom((id - 1) >>> 0);
    }
    return index < this.long.length ? this.long[index] : null;
  }

  /** Copies `list` into `arena` and clears it. `list` keeps its capacity. */
  static movedIn(list: Pinned<Vec<u32>>): Narrow<u32> {
    const all = list.all();
    if (!narrowAllFit(all)) return new Narrow<u32>([], copyToArena(list));
    list.length = 0;
    return new Narrow<u32>(narrowed(all, filled<u16>(all.length, 0)), []);
  }

  /** `movedIn`, into `block`. */
  static movedInto(block: Pinned<ListBlock>, on: Shelves, list: Pinned<Vec<u32>>): Narrow<u32> {
    const all = list.all();
    if (!narrowAllFit(all)) return new Narrow<u32>([], block.take(on.words, list));
    block.hasLists ||= all.length > 0;
    list.length = 0;
    return new Narrow<u32>(narrowed(all, on.shorts.take(all.length)), []);
  }

  shared(this: Pinned<Narrow<T_>>): Narrow<T_> {
    return new Narrow<T_>(this.short, this.long);
  }

  len(this: Pinned<Narrow<T_>>): usize {
    return Math.max(this.short.length, this.long.length);
  }

  /** Calls `change` on each id and stores the result in `arena`, so a shared list becomes this program's own copy. */
  changeEachIn(this: Pinned<Narrow<SymbolId>>, change: (a: Aim<SymbolId>) => void): void {
    const end = this.len();
    const all = pinned(new Vec<u32>());
    for (let item = 0; item < end; item++) {
      const idAt = this.idAt(item);
      if (idAt === null) continue;
      all.push(idAt);
    }
    const all2 = all.all();
    for (let i = 0; i < all2.length; i++) change(oneOf(all2, i));
    this.become(Narrow.movedIn(all));
  }
}

function narrowed(ids: Lasting<u32[]>, short: Lasting<u16[]>): Lasting<u16[]> {
  for (let i = 0; i < short.length; i++) short[i] = (ids[i] + 1) & 0xffff;
  return short;
}

function narrowAllFit<T_ extends number>(list: Lasting<T_[]>): boolean {
  "use inline";
  let sum: u32 = 0;
  for (const item of list) sum = (sum | (item + 1)) >>> 0;
  return sum <= 0xffff;
}

/** `FileIn::lazy` of a loaded file. */
export class Lazy implements Value {
  constructor(
    public session: Pinned<Session>,
    public cells: Pinned<LazyCells>,
    /** Holds the long lists of a file that owns them. */
    readonly block: Inline<Pinned<ListBlock>>,
  ) {}

  moved(): Lazy {
    return new Lazy(this.session, this.cells, this.block.moved());
  }

  become(this: Pinned<Lazy>, other: Lazy): void {
    this.session = other.session;
    this.cells = other.cells;
    this.block.become(other.block);
  }
}

/**
 * Data computed from a loaded file on demand, by the first thread that needs it.
 *
 * On the regular heap and without a lifetime, so that the lifetime of a reference to the cells can be shortened. A
 * lifetime inside a `OnceLock` can't be. A program's files are never dropped, so the session owns the cells
 * (`Session.keep`).
 */
export class LazyCells implements Value {
  readonly parentsAt: Inline<Lasting<(Parents | null)[]>, 1>;

  get parents(): Parents | null {
    return this.parentsAt[0];
  }

  set parents(x: Parents | null) {
    this.parentsAt[0] = x;
  }

  readonly nearestHoldersAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get nearestHolders(): Lasting<Node[]> | null {
    return this.nearestHoldersAt[0];
  }

  set nearestHolders(x: Lasting<Node[]> | null) {
    this.nearestHoldersAt[0] = x;
  }

  readonly kindsAt: Inline<Lasting<(Lasting<u16[]> | null)[]>, 1>;

  get kinds(): Lasting<u16[]> | null {
    return this.kindsAt[0];
  }

  set kinds(x: Lasting<u16[]> | null) {
    this.kindsAt[0] = x;
  }

  readonly ownersAt: Inline<Lasting<(Owners | null)[]>, 1>;

  get owners(): Owners | null {
    return this.ownersAt[0];
  }

  set owners(x: Owners | null) {
    this.ownersAt[0] = x;
  }

  readonly ambientOrTypeRangesAt: Inline<Lasting<(Lasting<TextRange[]> | null)[]>, 1>;

  get ambientOrTypeRanges(): Lasting<TextRange[]> | null {
    return this.ambientOrTypeRangesAt[0];
  }

  set ambientOrTypeRanges(x: Lasting<TextRange[]> | null) {
    this.ambientOrTypeRangesAt[0] = x;
  }

  readonly typeQueryRangesAt: Inline<Lasting<(Lasting<TextRange[]> | null)[]>, 1>;

  get typeQueryRanges(): Lasting<TextRange[]> | null {
    return this.typeQueryRangesAt[0];
  }

  set typeQueryRanges(x: Lasting<TextRange[]> | null) {
    this.typeQueryRangesAt[0] = x;
  }

  readonly classExtendsRangesAt: Inline<Lasting<(Lasting<TextRange[]> | null)[]>, 1>;

  get classExtendsRanges(): Lasting<TextRange[]> | null {
    return this.classExtendsRangesAt[0];
  }

  set classExtendsRanges(x: Lasting<TextRange[]> | null) {
    this.classExtendsRangesAt[0] = x;
  }

  readonly uncheckedJsdocRangesAt: Inline<Lasting<(Lasting<TextRange[]> | null)[]>, 1>;

  get uncheckedJsdocRanges(): Lasting<TextRange[]> | null {
    return this.uncheckedJsdocRangesAt[0];
  }

  set uncheckedJsdocRanges(x: Lasting<TextRange[]> | null) {
    this.uncheckedJsdocRangesAt[0] = x;
  }

  readonly keywordIdentifiersAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get keywordIdentifiers(): Lasting<Node[]> | null {
    return this.keywordIdentifiersAt[0];
  }

  set keywordIdentifiers(x: Lasting<Node[]> | null) {
    this.keywordIdentifiersAt[0] = x;
  }

  readonly hasAmbientNodesAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get hasAmbientNodes(): boolean | null {
    return this.hasAmbientNodesAt[0];
  }

  set hasAmbientNodes(x: boolean | null) {
    this.hasAmbientNodesAt[0] = x;
  }

  readonly ambientRangesHoldEveryAmbientNodeAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get ambientRangesHoldEveryAmbientNode(): boolean | null {
    return this.ambientRangesHoldEveryAmbientNodeAt[0];
  }

  set ambientRangesHoldEveryAmbientNode(x: boolean | null) {
    this.ambientRangesHoldEveryAmbientNodeAt[0] = x;
  }

  readonly namesThatHoldOwnRequiresAt: Inline<Lasting<(Lasting<[u32, boolean][]> | null)[]>, 1>;

  get namesThatHoldOwnRequires(): Lasting<[SymbolId, boolean][]> | null {
    return this.namesThatHoldOwnRequiresAt[0];
  }

  set namesThatHoldOwnRequires(x: Lasting<[SymbolId, boolean][]> | null) {
    this.namesThatHoldOwnRequiresAt[0] = x;
  }

  readonly namesUsedOtherwiseThanCalledAt: Inline<Lasting<(Lasting<[u32, OtherUse][]> | null)[]>, 1>;

  get namesUsedOtherwiseThanCalled(): Lasting<[SymbolId, OtherUse][]> | null {
    return this.namesUsedOtherwiseThanCalledAt[0];
  }

  set namesUsedOtherwiseThanCalled(x: Lasting<[SymbolId, OtherUse][]> | null) {
    this.namesUsedOtherwiseThanCalledAt[0] = x;
  }

  readonly identifiersByNameAt: Inline<Lasting<(Lasting<[u32, u32][]> | null)[]>, 1>;

  get identifiersByName(): Lasting<[SemaAtom, ExprId][]> | null {
    return this.identifiersByNameAt[0];
  }

  set identifiersByName(x: Lasting<[SemaAtom, ExprId][]> | null) {
    this.identifiersByNameAt[0] = x;
  }

  readonly earlyErrorsInEvaluationsAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get earlyErrorsInEvaluations(): Lasting<u32[]> | null {
    return this.earlyErrorsInEvaluationsAt[0];
  }

  set earlyErrorsInEvaluations(x: Lasting<u32[]> | null) {
    this.earlyErrorsInEvaluationsAt[0] = x;
  }

  constructor(
    /** `node.Parent`, by `Node`: `File.parent`. */
    parents: Parents | null,
    /** `File.nearestHolder` */
    nearestHolders: Lasting<Node[]> | null,
    /** `File.kind` */
    kinds: Lasting<u16[]> | null,
    /** `FnId.toNode`, `ClassId.toNode` */
    owners: Owners | null,
    /** `File.isInAmbientOrTypeNode` */
    ambientOrTypeRanges: Lasting<TextRange[]> | null,
    /** `File.isInTypeQuery` */
    typeQueryRanges: Lasting<TextRange[]> | null,
    /** `File.isInClassExtends` */
    classExtendsRanges: Lasting<TextRange[]> | null,
    uncheckedJsdocRanges: Lasting<TextRange[]> | null,
    /** `File.keywordIdentifiers` */
    keywordIdentifiers: Lasting<Node[]> | null,
    hasAmbientNodes: boolean | null,
    ambientRangesHoldEveryAmbientNode: boolean | null,
    namesThatHoldOwnRequires: Lasting<[SymbolId, boolean][]> | null,
    namesUsedOtherwiseThanCalled: Lasting<[SymbolId, OtherUse][]> | null,
    identifiersByName: Lasting<[SemaAtom, ExprId][]> | null,
    /** `File.is_valid_evaluation` */
    earlyErrorsInEvaluations: Lasting<u32[]> | null,
  ) {
    this.parentsAt = [parents];
    this.nearestHoldersAt = [nearestHolders];
    this.kindsAt = [kinds];
    this.ownersAt = [owners];
    this.ambientOrTypeRangesAt = [ambientOrTypeRanges];
    this.typeQueryRangesAt = [typeQueryRanges];
    this.classExtendsRangesAt = [classExtendsRanges];
    this.uncheckedJsdocRangesAt = [uncheckedJsdocRanges];
    this.keywordIdentifiersAt = [keywordIdentifiers];
    this.hasAmbientNodesAt = [hasAmbientNodes];
    this.ambientRangesHoldEveryAmbientNodeAt = [ambientRangesHoldEveryAmbientNode];
    this.namesThatHoldOwnRequiresAt = [namesThatHoldOwnRequires];
    this.namesUsedOtherwiseThanCalledAt = [namesUsedOtherwiseThanCalled];
    this.identifiersByNameAt = [identifiersByName];
    this.earlyErrorsInEvaluationsAt = [earlyErrorsInEvaluations];
  }

  moved(): LazyCells {
    return new LazyCells(
      this.parents,
      this.nearestHolders,
      this.kinds,
      this.owners,
      this.ambientOrTypeRanges,
      this.typeQueryRanges,
      this.classExtendsRanges,
      this.uncheckedJsdocRanges,
      this.keywordIdentifiers,
      this.hasAmbientNodes,
      this.ambientRangesHoldEveryAmbientNode,
      this.namesThatHoldOwnRequires,
      this.namesUsedOtherwiseThanCalled,
      this.identifiersByName,
      this.earlyErrorsInEvaluations,
    );
  }

  become(this: Pinned<LazyCells>, other: LazyCells): void {
    this.parents = other.parents;
    this.nearestHolders = other.nearestHolders;
    this.kinds = other.kinds;
    this.owners = other.owners;
    this.ambientOrTypeRanges = other.ambientOrTypeRanges;
    this.typeQueryRanges = other.typeQueryRanges;
    this.classExtendsRanges = other.classExtendsRanges;
    this.uncheckedJsdocRanges = other.uncheckedJsdocRanges;
    this.keywordIdentifiers = other.keywordIdentifiers;
    this.hasAmbientNodes = other.hasAmbientNodes;
    this.ambientRangesHoldEveryAmbientNode = other.ambientRangesHoldEveryAmbientNode;
    this.namesThatHoldOwnRequires = other.namesThatHoldOwnRequires;
    this.namesUsedOtherwiseThanCalled = other.namesUsedOtherwiseThanCalled;
    this.identifiersByName = other.identifiersByName;
    this.earlyErrorsInEvaluations = other.earlyErrorsInEvaluations;
  }

  static default(): Pinned<LazyCells> {
    return LazyCells.default2();
  }

  static default2(): LazyCells {
    "use inline";
    return new LazyCells(
      lazyCellDefault<Parents>(),
      /* nearestHolders */ lazyCellDefault<Lasting<Node[]>>(),
      /* kinds */ lazyCellDefault<Lasting<u16[]>>(),
      lazyCellDefault<Owners>(),
      /* ambientOrTypeRanges */ lazyCellDefault<Lasting<TextRange[]>>(),
      /* typeQueryRanges */ lazyCellDefault<Lasting<TextRange[]>>(),
      /* classExtendsRanges */ lazyCellDefault<Lasting<TextRange[]>>(),
      /* uncheckedJsdocRanges */ lazyCellDefault<Lasting<TextRange[]>>(),
      /* keywordIdentifiers */ lazyCellDefault<Lasting<Node[]>>(),
      /* hasAmbientNodes */ lazyCellDefault<boolean>(),
      /* ambientRangesHoldEveryAmbientNode */ lazyCellDefault<boolean>(),
      /* namesThatHoldOwnRequires */ lazyCellDefault<Lasting<[SymbolId, boolean][]>>(),
      /* namesUsedOtherwiseThanCalled */ lazyCellDefault<Lasting<[SymbolId, OtherUse][]>>(),
      /* identifiersByName */ lazyCellDefault<Lasting<[SemaAtom, ExprId][]>>(),
      /* earlyErrorsInEvaluations */ lazyCellDefault<Lasting<u32[]>>(),
    );
  }
}

function lazyCellDefault<T_>(): T_ | null {
  return newLazyCell<T_>();
}

function newLazyCell<T_>(): T_ | null {
  return null;
}

/** The cells of every file without nodes. What's computed from such a file is the same for all of them. */
const EMPTY_FILE_CELLS: Pinned<LazyCells> = new LazyCells(
  newLazyCell<Parents>(),
  /* nearestHolders */ newLazyCell<Lasting<Node[]>>(),
  /* kinds */ newLazyCell<Lasting<u16[]>>(),
  newLazyCell<Owners>(),
  /* ambientOrTypeRanges */ newLazyCell<Lasting<TextRange[]>>(),
  /* typeQueryRanges */ newLazyCell<Lasting<TextRange[]>>(),
  /* classExtendsRanges */ newLazyCell<Lasting<TextRange[]>>(),
  /* uncheckedJsdocRanges */ newLazyCell<Lasting<TextRange[]>>(),
  /* keywordIdentifiers */ newLazyCell<Lasting<Node[]>>(),
  /* hasAmbientNodes */ newLazyCell<boolean>(),
  /* ambientRangesHoldEveryAmbientNode */ newLazyCell<boolean>(),
  /* namesThatHoldOwnRequires */ newLazyCell<Lasting<[SymbolId, boolean][]>>(),
  /* namesUsedOtherwiseThanCalled */ newLazyCell<Lasting<[SymbolId, OtherUse][]>>(),
  /* identifiersByName */ newLazyCell<Lasting<[SemaAtom, ExprId][]>>(),
  /* earlyErrorsInEvaluations */ newLazyCell<Lasting<u32[]>>(),
);

/** Copies `list` to a block of exactly its size in `arena` and clears it. `list` keeps its capacity. */
export function copyToArena<T>(list: Pinned<Vec<T>>): Lasting<T[]> {
  if (list.length === 0) return [];
  const exact = exactCopy(list.all());
  list.length = 0;
  return exact;
}

export function fewToArena<T>(list: Pinned<Vec<T>>): Pinned<Vec<T>> | null {
  "use inline";
  if (list.length === 0) return null;
  const exact = arenaFewFromIterIn(list.all());
  list.length = 0;
  return exact;
}

export const enum Chain {
  No,
  /** `a?.b` */
  Start,
  /** The `.c` of `a?.b.c` */
  Continue,
}

export const enum UnOp {
  Plus,
  Minus,
  BitNot,
  Not,
  Typeof,
  Void,
  Delete,
  PreInc,
  PreDec,
  PostInc,
  PostDec,
}

export const enum BinOp {
  Add,
  Sub,
  Mul,
  Div,
  Rem,
  Pow,
  Shl,
  Shr,
  UShr,
  BitAnd,
  BitOr,
  BitXor,
  Lt,
  Le,
  Gt,
  Ge,
  EqEq,
  NotEq,
  EqEqEq,
  NotEqEq,
  In,
  Instanceof,
  And,
  Or,
  Nullish,
  Comma,
}

export class Expr implements Value {
  constructor(
    readonly kind: ExprKind,
    readonly pos: u32,
    /** `node.End()`, excluding enclosing parentheses. */
    readonly end: u32,
  ) {}

  withKind(value: ExprKind): Expr {
    "use inline";
    return new Expr(value, this.pos, this.end);
  }

  withEnd(value: u32): Expr {
    "use inline";
    return new Expr(this.kind, this.pos, value);
  }

  withPos(value: u32): Expr {
    "use inline";
    return new Expr(this.kind, value, this.end);
  }
}

export const enum ExprKindTag {
  Missing,
  Ident,
  /** `#x` as an expression by itself: the left operand of `in`, or misplaced. The name of `a.#x` is in `Dot`. */
  PrivateIdentifier,
  This,
  Super,
  Null,
  True,
  False,
  /** An index into `File.numbers`. */
  Number,
  String,
  BigInt,
  /** `/pattern/flags`, both as written. */
  Regex,
  /**
   * The substitutions. The texts between them, one more than the substitutions, directly follow them in
   * `File.ids`. See `File.template_texts`.
   */
  Template,
  /** The tag is the callee, the substitutions are the arguments. */
  TaggedTemplate,
  /** Holes are `Missing`. */
  Array,
  Object,
  Fn,
  Class,
  /** `name` starts with `#` for a private name. */
  Dot,
  Index,
  Call,
  New,
  Unary,
  Binary,
  /** `op` is `null` for plain `=`. */
  Assign,
  /** `test ? yes : no` */
  Cond,
  Spread,
  Await,
  Yield,
  As,
  Satisfies,
  AsConst,
  NonNull,
  /** `f<T>` that isn't called. */
  Instantiation,
  Jsx,
  /**
   * `import(specifier, ..)`. `args` is never empty. The first is the specifier, or a missing expression if there is
   * none. Type arguments are an error (1326). See `File.type_args_of_import_call`.
   */
  ImportCall,
  ImportMeta,
  /** `new.target`, with the name as written in the source, because any word forms a meta property. */
  NewTarget,
  /** Text between the tags of a JSX element: its value, with lines joined and entities decoded. Its tag is `String`. */
  JsxText,
}
export type ExprKind =
  | { readonly kind: ExprKindTag.Missing }
  | { readonly kind: ExprKindTag.Ident; readonly value: SemaAtom }
  | { readonly kind: ExprKindTag.PrivateIdentifier; readonly value: SemaAtom }
  | { readonly kind: ExprKindTag.This }
  | { readonly kind: ExprKindTag.Super }
  | { readonly kind: ExprKindTag.Null }
  | { readonly kind: ExprKindTag.True }
  | { readonly kind: ExprKindTag.False }
  | { readonly kind: ExprKindTag.Number; readonly value: u32 }
  | { readonly kind: ExprKindTag.String; readonly value: SemaAtom }
  | { readonly kind: ExprKindTag.BigInt; readonly value: SemaAtom }
  | { readonly kind: ExprKindTag.Regex; readonly pattern: SemaAtom; readonly flags: SemaAtom }
  | { readonly kind: ExprKindTag.Template; readonly exprs: IdList<ExprId> }
  | { readonly kind: ExprKindTag.TaggedTemplate; readonly value: CallId }
  | { readonly kind: ExprKindTag.Array; readonly value: IdList<ExprId> }
  | { readonly kind: ExprKindTag.Object; readonly value: Span<PropId> }
  | { readonly kind: ExprKindTag.Fn; readonly value: FnId }
  | { readonly kind: ExprKindTag.Class; readonly value: ClassId }
  | { readonly kind: ExprKindTag.Dot; readonly obj: ExprId; readonly name: SemaAtom; readonly chain: Chain; readonly nameBeforeEnd: u16 }
  | { readonly kind: ExprKindTag.Index; readonly obj: ExprId; readonly index: ExprId; readonly chain: Chain }
  | { readonly kind: ExprKindTag.Call; readonly value: CallId }
  | { readonly kind: ExprKindTag.New; readonly value: CallId }
  | { readonly kind: ExprKindTag.Unary; readonly op: UnOp; readonly operand: ExprId }
  | { readonly kind: ExprKindTag.Binary; readonly op: BinOp; readonly left: ExprId; readonly right: ExprId }
  | { readonly kind: ExprKindTag.Assign; readonly op: u8; readonly target: ExprId; readonly value: ExprId }
  | { readonly kind: ExprKindTag.Cond; readonly test: ExprId; readonly branches: BranchesAt }
  | { readonly kind: ExprKindTag.Spread; readonly value: ExprId }
  | { readonly kind: ExprKindTag.Await; readonly value: ExprId }
  | { readonly kind: ExprKindTag.Yield; readonly value: ExprId; readonly star: boolean }
  | { readonly kind: ExprKindTag.As; readonly expr: ExprId; readonly ty: TypeNodeId }
  | { readonly kind: ExprKindTag.Satisfies; readonly expr: ExprId; readonly ty: TypeNodeId }
  | { readonly kind: ExprKindTag.AsConst; readonly value: ExprId }
  | { readonly kind: ExprKindTag.NonNull; readonly value: ExprId }
  | { readonly kind: ExprKindTag.Instantiation; readonly expr: ExprId; readonly typeArgs: u32 }
  | { readonly kind: ExprKindTag.Jsx; readonly value: JsxId }
  | { readonly kind: ExprKindTag.ImportCall; readonly args: IdList<ExprId> }
  | { readonly kind: ExprKindTag.ImportMeta }
  | { readonly kind: ExprKindTag.NewTarget; readonly value: SemaAtom }
  | { readonly kind: ExprKindTag.JsxText; readonly value: SemaAtom };

/** `nameBeforeEnd` of a `Dot` whose name position is in `FileIn::farNames` instead. */
export const FAR: u16 = 0xffff;

/** `FAR` of the `Dot` that a build makes of `a["b"]`. Use `FileIn::writtenKind`. */
export const FAR_IN_BRACKETS: u16 = FAR - 1;

/** `FileIn::stmtModifiers` for callers that only have the file's list. */
export function stmtModifiersIn(modifiersOfStmts: Lasting<[StmtId, Span<ModifierId>][]>, s: StmtId): Span<ModifierId> {
  "use inline";
  const found = searchBy(modifiersOfStmts, x => stmtIdCmp(x[0], s));
  return !(found instanceof ThrownUsize) ? modifiersOfStmts[found][1] : EMPTY_SPAN;
}

/** `FileIn::templateOf` for callers that only have the file's list. */
export function templateIn(taggedTemplates: Lasting<[CallId, ExprId][]>, call: CallId): ExprId {
  "use inline";
  const found = searchBy(taggedTemplates, x => callIdCmp(x[0], call));
  return !(found instanceof ThrownUsize) ? taggedTemplates[found][1] : EXPR_ID_NONE;
}

/** `FileIn::namePos` for callers that only have the file's lists. */
export function namePosIn(exprs: Lasting<Expr[]>, farNames: Lasting<[ExprId, u32][]>, e: ExprId): u32 {
  "use inline";
  const expr = e < exprs.length ? exprs[e] : null;
  if (expr !== null && expr.kind.kind === ExprKindTag.Dot) {
    const nameBeforeEnd = expr.kind.nameBeforeEnd;
    const end = expr.end;
    if (nameBeforeEnd < FAR_IN_BRACKETS) return (end - nameBeforeEnd) >>> 0;
  }
  return farNamePos(farNames, e);
}

function farNamePos(farNames: Lasting<[ExprId, u32][]>, e: ExprId): u32 {
  "use cold";
  const found = searchBy(farNames, x => exprIdCmp(x[0], e));
  return !(found instanceof ThrownUsize) ? farNames[found][1] : 0;
}

/** The kind of an expression, without its payload. */
export const enum ExprTag {
  Missing,
  Ident,
  PrivateIdentifier,
  This,
  Super,
  Null,
  True,
  False,
  Number,
  String,
  BigInt,
  Regex,
  Template,
  TaggedTemplate,
  Array,
  Object,
  Fn,
  Class,
  Dot,
  Index,
  Call,
  New,
  Unary,
  Binary,
  Assign,
  Cond,
  Spread,
  Await,
  Yield,
  As,
  Satisfies,
  AsConst,
  NonNull,
  Instantiation,
  Jsx,
  ImportCall,
  ImportMeta,
  NewTarget,
}

export const EXPR_TAG_COUNT: usize = 38;

export function exprKindTag(self: ExprKind): ExprTag {
  return TAG_TABLE_2[self.kind];
}

/** The kind of a pattern, without its payload. */
const enum PatTag {
  Missing,
  Ident,
  Object,
  Array,
}

/** The kind of a statement, without its payload. */
const enum StmtTag {
  Empty,
  Debugger,
  Expr,
  Var,
  Fn,
  Class,
  Interface,
  TypeAlias,
  Enum,
  Module,
  Return,
  If,
  For,
  ForIn,
  ForOf,
  While,
  DoWhile,
  Block,
  Switch,
  Try,
  Throw,
  Break,
  Continue,
  Labeled,
  Import,
  ImportEquals,
  ExportNamed,
  ExportStar,
  ExportDefault,
  ExportAssign,
  ExportAsNamespace,
}

/** The kind of a type, without its payload. */
export const enum TypeTag {
  Error,
  Heritage,
  Keyword,
  Ref,
  StringLit,
  NumberLit,
  BigIntLit,
  BoolLit,
  Template,
  Array,
  Tuple,
  Union,
  Intersection,
  Fn,
  Object,
  Cond,
  Infer,
  Mapped,
  IndexedAccess,
  Keyof,
  Readonly,
  UniqueSymbol,
  Unique,
  JSDoc,
  Typeof,
  Import,
  Predicate,
}

export const PAT_TAG_COUNT: usize = 4;

export const STMT_TAG_COUNT: usize = 31;

export const TYPE_TAG_COUNT: usize = 27;

export function patKindTag(self: PatKind): PatTag {
  "use inline";
  switch (self.kind) {
    case PatKindTag.Missing:
      return PatTag.Missing;
    case PatKindTag.Ident:
      return PatTag.Ident;
    case PatKindTag.Object:
      return PatTag.Object;
    case PatKindTag.Array:
      return PatTag.Array;
  }
}

export function stmtKindTag(self: StmtKind): StmtTag {
  return TAG_TABLE_3[self.kind];
}

export function typeNodeKindTag(self: TypeNodeKind): TypeTag {
  return self.kind as int;
}

/** A file's expressions, grouped by kind. Within a kind they keep the order of the file's list. */
export class ExprsByKind implements Value {
  readonly others: Inline<Lasting<i32[]>, 1> = [0];

  constructor(
    readonly ids: Inline<Pinned<Vec<ExprId>>>,
    readonly starts: Inline<Lasting<u32[]>, 39>,
  ) {}

  static new(file: Pinned<FileInInArena>, room: Pinned<RowRoom> | null): ExprsByKind {
    const starts = filled39U32(0);
    const end = file.exprs.length;
    for (let i = 0; i < end; i++) starts[exprKindTag(fileInCheckedKind(file, i)) + 1]++;
    for (let i = 0; i < EXPR_TAG_COUNT; i++) starts[i + 1] += starts[i];
    const next = copied39U32(starts);
    const ids = filledIn(room, end, EXPR_ID_NONE);
    for (let i = 0; i < end; i++) ids[next[exprKindTag(fileInCheckedKind(file, i))]++] = i;
    return new ExprsByKind(vecOf(ids), starts.slice());
  }

  of(this: Pinned<ExprsByKind>, tag: ExprTag): Lasting<ExprId[]> {
    "use inline";
    return subarray(this.ids.room, this.starts[tag], this.starts[tag + 1]);
  }
}

export class Call implements Value {
  constructor(
    readonly callee: ExprId,
    readonly args: IdList<ExprId>,
    readonly typeArgs: u32,
    /**
     * Position of the `)`. `u32::MAX` for `new C`. A tagged template has `u32::MAX` or
     * `INCOMPLETE_TEMPLATE`.
     */
    readonly closePos: u32,
    readonly chain: Chain,
    /** `/* @__PURE__ * /` or `/* #__PURE__ * /` is the last comment before the first token of the `Call` or `New`, and the member and call chain that starts there ends in a `Call` or a `New`. */
    readonly isPure: boolean,
  ) {}

  withIsPure(value: boolean): Call {
    "use inline";
    return new Call(this.callee, this.args, this.typeArgs, this.closePos, this.chain, /* isPure */ value);
  }

  withArgs(value: IdList<ExprId>): Call {
    "use inline";
    return new Call(this.callee, /* args */ value, this.typeArgs, this.closePos, this.chain, this.isPure);
  }

  withCallee(value: ExprId): Call {
    "use inline";
    return new Call(/* callee */ value, this.args, this.typeArgs, this.closePos, this.chain, this.isPure);
  }

  withTypeArgs(value: u32): Call {
    "use inline";
    return new Call(this.callee, this.args, /* typeArgs */ value, this.closePos, this.chain, this.isPure);
  }
}

/** `Call.closePos` of a tagged template whose last piece of text is missing or unterminated (`callIsIncomplete`). */
export const INCOMPLETE_TEMPLATE: u32 = 0xffffffff - 1;

function propKeyHash_1525(self: PropKey, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case PropKeyKind.Name: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case PropKeyKind.Private: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case PropKeyKind.Computed: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    default:
      return;
  }
}

export const enum PropKeyKind {
  None,
  /** An identifier, a string, or a number formatted like `String(n)`. Also `["a"]` and `[0]`. */
  Name,
  Private,
  /**
   * `[e]`, unless `e` is a bare string or numeric literal. `IsDynamicName`: `[("a")]` and `["a" as T]` are
   * evaluated. `[-1]` is stored like this too, though it isn't a dynamic name.
   */
  Computed,
}
export type PropKey =
  | { readonly kind: PropKeyKind.None }
  | { readonly kind: PropKeyKind.Name; readonly value: SemaAtom }
  | { readonly kind: PropKeyKind.Private; readonly value: SemaAtom }
  | { readonly kind: PropKeyKind.Computed; readonly value: ExprId };

export function propKeyName(self: PropKey): SemaAtom | null {
  "use inline";
  if (self.kind === PropKeyKind.Name || self.kind === PropKeyKind.Private) return self.value;
  return null;
}

export const enum PropKind {
  Init,
  Shorthand,
  Spread,
  Method,
  Getter,
  Setter,
}

/** The syntactic form of a name whose text is in `PropKey.Name`. */
export const enum NameKind {
  Identifier,
  StringLiteral,
  NumericLiteral,
  /** `["a"]` */
  ComputedString,
  /** `[0]` */
  ComputedNumber,
  /** The name of a JSX attribute: `a`, `a-b`, `a:b`. A spread attribute has this kind too. */
  Jsx,
}

/** A property of an object literal, or an attribute of a JSX element. */
export class Prop implements Value {
  constructor(
    readonly kind: PropKind,
    readonly key: PropKey,
    readonly nameKind: NameKind,
    readonly value: ExprId,
    readonly pos: u32,
    /** Position of its first token: a modifier, `get`, `set`, `*`, `...`, or `pos`. */
    readonly start: u32,
    /** `node.End()`. 0 if the parser didn't record it. */
    readonly end: u32,
    /** Position of `PostfixToken`, the `?` or `!` after the name. 0 if there is none. */
    readonly postfixToken: u32,
  ) {}

  withKey(value: PropKey): Prop {
    "use inline";
    return new Prop(this.kind, /* key */ value, this.nameKind, this.value, this.pos, this.start, this.end, this.postfixToken);
  }

  withValue(value: ExprId): Prop {
    "use inline";
    return new Prop(this.kind, this.key, this.nameKind, value, this.pos, this.start, this.end, this.postfixToken);
  }

  withKind(value: PropKind): Prop {
    "use inline";
    return new Prop(/* kind */ value, this.key, this.nameKind, this.value, this.pos, this.start, this.end, this.postfixToken);
  }

  withNameKind(value: NameKind): Prop {
    "use inline";
    return new Prop(this.kind, this.key, /* nameKind */ value, this.value, this.pos, this.start, this.end, this.postfixToken);
  }

  withEnd(value: u32): Prop {
    "use inline";
    return new Prop(this.kind, this.key, this.nameKind, this.value, this.pos, this.start, /* end */ value, this.postfixToken);
  }
}

/** `IsIntrinsicJsxName` */
export function isIntrinsicJsxName(name: Bytes): boolean {
  "use inline";
  return (name.length > 0 && isAsciiLower(name[0])) || containsChar(name, ch("-"));
}

export class Jsx implements Value {
  constructor(
    /**
     * `TagName` of the opening element. `NONE` for a fragment. A name that isn't an identifier outside JSX is a
     * `String`: `a-b`, `a:b`.
     */
    readonly tag: ExprId,
    /**
     * `TagName` of the `JsxClosingElement`. `NONE` for `<tag />` and for a fragment. A missing
     * expression if the name or the whole tag is missing. After a syntax error the two names may
     * differ.
     */
    readonly closeTag: ExprId,
    readonly attrs: Span<PropId>,
    readonly children: IdList<ExprId>,
    readonly typeArgs: IdList<TypeNodeId>,
    /** `End()` of the `JsxOpeningElement`, the `JsxOpeningFragment` or the `JsxSelfClosingElement`. */
    readonly openingEnd: u32,
    /** Start of `</tag>`, or the position where it is missing. `u32::MAX` for `<tag />`. */
    readonly closePos: u32,
    /** `End()` of the element or fragment. */
    readonly end: u32,
  ) {}

  withTag(value: ExprId): Jsx {
    "use inline";
    return new Jsx(/* tag */ value, this.closeTag, this.attrs, this.children, this.typeArgs, this.openingEnd, this.closePos, this.end);
  }

  withTypeArgs(value: IdList<TypeNodeId>): Jsx {
    "use inline";
    return new Jsx(this.tag, this.closeTag, this.attrs, this.children, /* typeArgs */ value, this.openingEnd, this.closePos, this.end);
  }

  withAttrs(value: Span<PropId>): Jsx {
    "use inline";
    return new Jsx(this.tag, this.closeTag, /* attrs */ value, this.children, this.typeArgs, this.openingEnd, this.closePos, this.end);
  }

  withEnd(value: u32): Jsx {
    "use inline";
    return new Jsx(this.tag, this.closeTag, this.attrs, this.children, this.typeArgs, this.openingEnd, this.closePos, /* end */ value);
  }

  withOpeningEnd(value: u32): Jsx {
    "use inline";
    return new Jsx(this.tag, this.closeTag, this.attrs, this.children, this.typeArgs, /* openingEnd */ value, this.closePos, this.end);
  }

  withChildren(value: IdList<ExprId>): Jsx {
    "use inline";
    return new Jsx(this.tag, this.closeTag, this.attrs, /* children */ value, this.typeArgs, this.openingEnd, this.closePos, this.end);
  }

  withClosePos(value: u32): Jsx {
    "use inline";
    return new Jsx(this.tag, this.closeTag, this.attrs, this.children, this.typeArgs, this.openingEnd, /* closePos */ value, this.end);
  }

  withCloseTag(value: ExprId): Jsx {
    "use inline";
    return new Jsx(this.tag, /* closeTag */ value, this.attrs, this.children, this.typeArgs, this.openingEnd, this.closePos, this.end);
  }
}

export class Pat implements Value {
  constructor(
    readonly kind: PatKind,
    readonly pos: u32,
    /** `node.End()` */
    readonly end: u32,
  ) {}
}

export const enum PatKindTag {
  Missing,
  Ident,
  Object,
  Array,
}
export type PatKind =
  | { readonly kind: PatKindTag.Missing }
  | { readonly kind: PatKindTag.Ident; readonly value: SemaAtom }
  | { readonly kind: PatKindTag.Object; readonly value: Span<PatPropId> }
  | { readonly kind: PatKindTag.Array; readonly value: Span<PatElemId> };

export class PatProp implements Value {
  constructor(
    readonly key: PropKey,
    readonly nameKind: NameKind,
    readonly value: PatId,
    readonly default_: ExprId,
    readonly isRest: boolean,
    /** Position of its first token: the property name or the `...`. */
    readonly pos: u32,
    /** Position of the property name. After `...` a name is an error (2566). */
    readonly keyPos: u32,
    /** `node.End()` */
    readonly end: u32,
  ) {}

  withIsRest(value: boolean): PatProp {
    "use inline";
    return new PatProp(this.key, this.nameKind, this.value, this.default_, /* isRest */ value, this.pos, this.keyPos, this.end);
  }

  withKey(value: PropKey): PatProp {
    "use inline";
    return new PatProp(/* key */ value, this.nameKind, this.value, this.default_, this.isRest, this.pos, this.keyPos, this.end);
  }
}

export class PatElem implements Value {
  constructor(
    /** `Missing` for a hole. */
    readonly pat: PatId,
    readonly default_: ExprId,
    readonly isRest: boolean,
    /** Position of its first token: the `...`, or `pat`. */
    readonly start: u32,
    /** `node.End()` */
    readonly end: u32,
  ) {}
}

export const enum VarKind {
  Var,
  Let,
  Const,
  Using,
  AwaitUsing,
}

export class VarDecl implements Value {
  constructor(
    readonly pat: PatId,
    readonly ty: TypeNodeId,
    readonly init: ExprId,
    readonly kind: VarKind,
    readonly flags: Flags,
    readonly loc: TextRange,
  ) {}

  withTy(value: TypeNodeId): VarDecl {
    "use inline";
    return new VarDecl(this.pat, /* ty */ value, this.init, this.kind, this.flags, this.loc);
  }

  withInit(value: ExprId): VarDecl {
    "use inline";
    return new VarDecl(this.pat, this.ty, /* init */ value, this.kind, this.flags, this.loc);
  }

  withLoc(value: TextRange): VarDecl {
    "use inline";
    return new VarDecl(this.pat, this.ty, this.init, this.kind, this.flags, /* loc */ value);
  }
}

/** A parameter list contains an `await` or a `yield`. */
export const SUSPENDS_IN_PARAMETERS: u32 = 1 << 0;

/** A variable statement, a function or a class is the body of an `if`, a loop, a `with` or a label. */
export const DECLARATION_AS_BODY: u32 = 1 << 1;

/** A getter has parameters, or a setter has none, several, or a rest parameter. */
export const ODD_ACCESSOR: u32 = 1 << 2;

/** `{ a = 1 }` in expression position. */
export const DEFAULT_IN_OBJECT: u32 = 1 << 3;

/**
 * A class has a second constructor or an `async` one, a member named `prototype` or `#constructor`, a member named
 * `constructor` that isn't its constructor, or two members with the same private name.
 */
export const NOTABLE_CLASS_MEMBER: u32 = 1 << 4;

/** A private name that no enclosing class declares, or `super.#a`. */
export const ODD_PRIVATE_NAME: u32 = 1 << 5;

/** `delete a`, `delete a.#b` */
export const DELETES_A_NAME: u32 = 1 << 6;

/** The body of a function starts with a string, which may be a directive. */
export const DIRECTIVE_IN_FUNCTION: u32 = 1 << 7;

/** A type parameter has a modifier: `<const T>`, `<in T>`. */
export const TYPE_PARAMETER_MODIFIER: u32 = 1 << 8;

/** `T?`, `?T`, `T!` or `!T` as a type, outside a comment. */
export const JSDOC_TYPE: u32 = 1 << 9;

/** A type predicate: `a is T`, `asserts a`. */
export const TYPE_PREDICATE: u32 = 1 << 10;

/** A declaration in the head of a `for-in` or a `for-of` has an initializer or a type. */
export const ODD_LOOP_HEAD: u32 = 1 << 11;

/** `export = a` */
export const EXPORT_ASSIGNMENT: u32 = 1 << 12;

/**
 * An `import` or an `export` in a JavaScript file may be inside a block, a function or the body of a statement.
 * Only set for oxc's dialect.
 */
export const NESTED_MODULE_SYNTAX: u32 = 1 << 13;

/**
 * Something other than a plain name or member is assigned to, incremented or decremented (`[a] = b`, `a?.b = 1`,
 * `a()++`), or the head of a `for-in` / `for-of` is an expression.
 */
export const ODD_TARGET: u32 = 1 << 16;

/** A scope may declare a name twice in a way that oxc rejects. Only set for oxc's dialect. */
export const MAY_REDECLARE: u32 = 1 << 17;

/**
 * A JavaScript file may export a name twice, or have `export { a }` without declaring `a` at its top level. Only
 * set for oxc's dialect.
 */
export const ODD_EXPORT: u32 = 1 << 18;

/** `new.target`, or `new.` followed by another name. */
export const NEW_TARGET: u32 = 1 << 19;

/** `for await` */
export const FOR_AWAIT: u32 = 1 << 20;

/**
 * A statement has a label, a `break` or a `continue` has a label, a `break` isn't inside a loop or a `switch` of
 * its function, or a `continue` isn't inside a loop of its function.
 */
export const ODD_JUMP: u32 = 1 << 21;

/** A statement in the body of a function or of a namespace starts with `declare`. */
export const NESTED_DECLARE: u32 = 1 << 22;

/** An `await`, a `yield` or an `await using` is in a static block, or in a function in one. */
export const SUSPENDS_IN_STATIC_BLOCK: u32 = 1 << 24;

/** `await using a = b` */
export const AWAIT_USING: u32 = 1 << 25;

/**
 * A list of variable declarations is empty or declares with `using`, a `const` or a pattern in it has no
 * initializer and isn't ambient, or the head of a `for-in` / `for-of` doesn't declare exactly one variable.
 */
export const ODD_DECLARATION: u32 = 1 << 26;

/** The parser treated a top-level `await`, `for await` or `await using` as a keyword. */
export const TOP_LEVEL_AWAIT: u32 = 1 << 27;

/** `import.meta` */
export const IMPORT_META: u32 = 1 << 28;

/** `010`, `08`, `"\1"` or `"\8"`, which only sloppy code allows. Only set for text that is compiled. */
export const LEGACY_OCTAL: u32 = 1 << 29;

/**
 * The text was read in a short form, and a part of it was not parsed: the blocks of functions, or what follows the
 * `import` and `export` statements at its head.
 */
export const LEFT_OUT: u32 = 1 << 30;

/** The bits that the parser only sets for oxc's dialect. In another dialect a clear bit means nothing. */
export const ONLY_IN_OXC_DIALECT: u32 = NESTED_MODULE_SYNTAX | MAY_REDECLARE | ODD_EXPORT;

export const enum ModifierKindTag {
  /** Exactly one flag (`ModifierToFlag`). */
  Keyword,
  Decorator,
}
export type ModifierKind =
  { readonly kind: ModifierKindTag.Keyword; readonly value: Flags } | { readonly kind: ModifierKindTag.Decorator; readonly value: ExprId };

/** `ModifierToFlag`. There is no `ModifierFlagsDecorator`. */
export function modifierKindFlag(self: ModifierKind): Flags {
  "use inline";
  if (self.kind === ModifierKindTag.Keyword) return self.value;
  return 0;
}

/** `scanner.TokenToString(modifier.Kind)` */
export function modifierText(modifier: Flags): string {
  "use inline";
  let found: [u32, string] | null = null;
  for (const item of TEXTS) {
    if (item[0] === modifier) {
      found = item;
      break;
    }
  }
  return found !== null ? found[1] : "";
}

const TEXTS: Lasting<[Flags, string][]> = [
  [FLAGS_ABSTRACT, "abstract"],
  [FLAGS_ACCESSOR, "accessor"],
  [FLAGS_ASYNC, "async"],
  [FLAGS_CONST, "const"],
  [FLAGS_AMBIENT, "declare"],
  [FLAGS_DEFAULT, "default"],
  [FLAGS_EXPORT, "export"],
  [FLAGS_IN, "in"],
  [FLAGS_OUT, "out"],
  [FLAGS_OVERRIDE, "override"],
  [FLAGS_PRIVATE, "private"],
  [FLAGS_PROTECTED, "protected"],
  [FLAGS_PUBLIC, "public"],
  [FLAGS_READONLY, "readonly"],
  [FLAGS_STATIC, "static"],
];

/** The TypeScript component that reports a `Diagnostic`. It determines when the checker reports it. */
export const enum DiagnosticKind {
  /** `SourceFile.Diagnostics()`: parser.go and scanner.go. `hasParseDiagnostics` counts only these. */
  Parse,
  /** `SourceFile.JSDiagnostics()` */
  Js,
  /** `SourceFile.JSDocDiagnostics()`. Reported only if the file is checked (`IsCheckJSEnabledForFile`). */
  JsDoc,
  /**
   * `grammarErrorOnNode` and similar, and the binder's identifier checks. Suppressed in a file that has parse
   * diagnostics.
   */
  Grammar,
  /** `c.error`. Not suppressed by parse diagnostics. */
  Checker,
  /**
   * An error from oxc's parser that TypeScript leaves to its checker. Only `Dialect.oxc` has these, and only `bun
   * lint` reads them. `bun_sema_parser`'s `oxc.rs` documents the fields.
   */
  Oxc,
  /** Like `Oxc`, for an error where oxc's parser gives up. */
  OxcFatal,
  /** Like `Oxc`, from the pass that builds oxc's scopes, which doesn't run on a file with an oxc parser error. */
  OxcSemantic,
  /**
   * A statement that parses with `await` as a name but not with `await` as the operator, in a file that nothing
   * before it makes a module. The tree has the first reading. `related`: the errors of the second.
   */
  OxcSecondReading,
}

/** `ast.Diagnostic` */
export class Diagnostic implements Value {
  constructor(
    public kind: DiagnosticKind,
    public start: u32,
    /** 0 means the end of the token at `start`. `Diagnostic.NO_LENGTH` means `start`. */
    public end: u32,
    public code: u32,
    /** The message arguments: `{0}`, `{1}`, ... */
    public args: Lasting<Bytes[]>,
    /** `AddRelatedInfo` */
    readonly related: Inline<Pinned<Records<Diagnostic>>>,
    public class_: DiagnosticClass,
  ) {}

  moved(): Diagnostic {
    return new Diagnostic(this.kind, this.start, this.end, this.code, this.args, this.related.moved(), this.class_);
  }

  become(this: Pinned<Diagnostic>, other: Diagnostic): void {
    this.kind = other.kind;
    this.start = other.start;
    this.end = other.end;
    this.code = other.code;
    this.args = other.args;
    this.related.become(other.related);
    this.class_ = other.class_;
  }

  clone(this: Pinned<Diagnostic>): Diagnostic {
    return new Diagnostic(
      this.kind,
      this.start,
      this.end,
      this.code,
      this.args.map(x => kept(x)),
      recordsOver(recordsMade(this.related.length, i => pinned(this.related.room[i].clone()))),
      this.class_,
    );
  }

  static new(kind: DiagnosticKind, at: [u32, u32], code: u32, args: Lasting<Bytes[]>): Diagnostic {
    return new Diagnostic(
      kind,
      /* start */ at[0],
      /* end */ at[1],
      code,
      mappedList<Bytes, Bytes>(args, item => kept(item)).all(),
      /* related */ new Records<Diagnostic>(),
      defaultClass(kind),
    );
  }

  withClass(this: Pinned<Diagnostic>, class_: DiagnosticClass): Diagnostic {
    "use inline";
    this.class_ = class_;
    return this.moved();
  }
}

/** The class of a diagnostic whose creator names none. */
function defaultClass(kind: DiagnosticKind): DiagnosticClass {
  return DEFAULT_CLASS_TABLE[kind];
}

/** An `end` that makes the range empty. An explicit end can't express that at offset 0. */
export const DIAGNOSTIC_NO_LENGTH: u32 = 0xffffffff;

/** One element of a `ModifierList`, which is in source order. */
export class Modifier implements Value {
  constructor(
    readonly kind: ModifierKind,
    readonly pos: u32,
  ) {}

  withKind(value: ModifierKind): Modifier {
    "use inline";
    return new Modifier(value, this.pos);
  }
}

export class Stmt implements Value {
  constructor(
    readonly kind: StmtKind,
    /** Position of its first token, including decorators and modifiers. */
    readonly start: u32,
    readonly loc: TextRange,
  ) {}

  withKind(value: StmtKind): Stmt {
    "use inline";
    return new Stmt(value, this.start, this.loc);
  }

  withStart(value: u32): Stmt {
    "use inline";
    return new Stmt(this.kind, value, this.loc);
  }

  withLoc(value: TextRange): Stmt {
    "use inline";
    return new Stmt(this.kind, this.start, value);
  }
}

export const enum StmtKindTag {
  Empty,
  Debugger,
  Expr,
  Var,
  Fn,
  Class,
  Interface,
  TypeAlias,
  Enum,
  Module,
  Return,
  If,
  For,
  /** `left` is a `Var` with one declaration, or an `Expr`. */
  ForIn,
  ForOf,
  While,
  DoWhile,
  Block,
  Switch,
  /** An initializer of `param` is an error (1197). */
  Try,
  Throw,
  Break,
  Continue,
  Labeled,
  Import,
  ImportEquals,
  /** `export { a as b }`, with or without `from`. */
  ExportNamed,
  /** `export * from spec`, `export * as alias from spec`, and the same after `export type` */
  ExportStar,
  ExportDefault,
  /** `export = e` */
  ExportAssign,
  ExportAsNamespace,
  /** Its tag is `Block`. */
  With,
  /** A statement of the directive prologue of the file or of a function. */
  Directive,
}
export type StmtKind =
  | { readonly kind: StmtKindTag.Empty }
  | { readonly kind: StmtKindTag.Debugger }
  | { readonly kind: StmtKindTag.Expr; readonly value: ExprId }
  | { readonly kind: StmtKindTag.Var; readonly value: Span<VarDeclId> }
  | { readonly kind: StmtKindTag.Fn; readonly value: FnId }
  | { readonly kind: StmtKindTag.Class; readonly value: ClassId }
  | { readonly kind: StmtKindTag.Interface; readonly value: InterfaceId }
  | { readonly kind: StmtKindTag.TypeAlias; readonly value: AliasId }
  | { readonly kind: StmtKindTag.Enum; readonly value: EnumId }
  | { readonly kind: StmtKindTag.Module; readonly value: ModuleId }
  | { readonly kind: StmtKindTag.Return; readonly value: ExprId }
  | { readonly kind: StmtKindTag.If; readonly test: ExprId; readonly yes: StmtId; readonly no: StmtId }
  | { readonly kind: StmtKindTag.For; readonly init: StmtId; readonly test: ExprId; readonly update: ExprId; readonly body: StmtId }
  | { readonly kind: StmtKindTag.ForIn; readonly left: StmtId; readonly expr: ExprId; readonly body: StmtId }
  | { readonly kind: StmtKindTag.ForOf; readonly left: StmtId; readonly expr: ExprId; readonly body: StmtId; readonly isAwait: boolean }
  | { readonly kind: StmtKindTag.While; readonly test: ExprId; readonly body: StmtId }
  | { readonly kind: StmtKindTag.DoWhile; readonly body: StmtId; readonly test: ExprId }
  | { readonly kind: StmtKindTag.Block; readonly value: IdList<StmtId> }
  | { readonly kind: StmtKindTag.Switch; readonly expr: ExprId; readonly cases: Span<CaseId> }
  | {
      readonly kind: StmtKindTag.Try;
      readonly block: StmtId;
      readonly param: VarDeclId;
      readonly handler: StmtId;
      readonly finalizer: StmtId;
    }
  | { readonly kind: StmtKindTag.Throw; readonly value: ExprId }
  | { readonly kind: StmtKindTag.Break; readonly value: SemaAtom }
  | { readonly kind: StmtKindTag.Continue; readonly value: SemaAtom }
  | { readonly kind: StmtKindTag.Labeled; readonly label: SemaAtom; readonly body: StmtId }
  | { readonly kind: StmtKindTag.Import; readonly value: ImportId }
  | { readonly kind: StmtKindTag.ImportEquals; readonly value: ImportEqualsId }
  | { readonly kind: StmtKindTag.ExportNamed; readonly value: ExportId }
  | {
      readonly kind: StmtKindTag.ExportStar;
      readonly spec: SemaAtom;
      readonly alias: SemaAtom;
      readonly typeOnly: boolean;
      readonly mode: ResolutionMode;
      readonly starPos: u32;
      readonly aliasPos: u32;
    }
  | { readonly kind: StmtKindTag.ExportDefault; readonly value: ExprId }
  | { readonly kind: StmtKindTag.ExportAssign; readonly value: ExprId }
  | { readonly kind: StmtKindTag.ExportAsNamespace; readonly value: SemaAtom }
  | { readonly kind: StmtKindTag.With; readonly object: ExprId; readonly body: StmtId }
  | { readonly kind: StmtKindTag.Directive; readonly expr: ExprId; readonly raw: SemaAtom };

function stmtKindMayHaveModifiers(self: StmtKind): boolean {
  let holds: boolean;
  switch (self.kind) {
    case StmtKindTag.Empty:
    case StmtKindTag.Debugger:
    case StmtKindTag.Expr:
    case StmtKindTag.Return:
    case StmtKindTag.If:
    case StmtKindTag.For:
    case StmtKindTag.ForIn:
    case StmtKindTag.ForOf:
    case StmtKindTag.While:
    case StmtKindTag.DoWhile:
    case StmtKindTag.Block:
    case StmtKindTag.Switch:
    case StmtKindTag.Try:
    case StmtKindTag.Throw:
    case StmtKindTag.Break:
    case StmtKindTag.Continue:
    case StmtKindTag.Labeled:
    case StmtKindTag.With:
    case StmtKindTag.Directive:
      holds = true;
      break;
    default:
      holds = false;
  }
  return !holds;
}

export class Case implements Value {
  constructor(
    /** `NONE` for `default`. */
    readonly test: ExprId,
    readonly body: IdList<StmtId>,
    readonly pos: u32,
    /** `node.End()` */
    readonly end: u32,
  ) {}

  withBody(value: IdList<StmtId>): Case {
    "use inline";
    return new Case(this.test, /* body */ value, this.pos, this.end);
  }
}

export const enum FnKind {
  Decl,
  Expr,
  Arrow,
  Method,
  Getter,
  Setter,
  Constructor,
  StaticBlock,
  /**
   * The remaining kinds never have a body: members of interfaces and type literals, and function
   * types.
   */
  CallSignature,
  ConstructSignature,
  FunctionType,
  ConstructorType,
  IndexSignature,
}

export const enum FnBodyKind {
  None,
  Block,
  Expr,
}
export type FnBody =
  | { readonly kind: FnBodyKind.None }
  | { readonly kind: FnBodyKind.Block; readonly value: IdList<StmtId> }
  | { readonly kind: FnBodyKind.Expr; readonly value: ExprId };

/** Anything with parameters and a return type. */
export class Func implements Value {
  constructor(
    readonly kind: FnKind,
    readonly flags: Flags,
    readonly name: SemaAtom,
    readonly namePos: u32,
    readonly typeParams: Span<TypeParamId>,
    readonly params: Span<ParamId>,
    /**
     * `GetThisParameter`: the first parameter, if it's named `this`. It isn't in `params`. The reparser synthesizes
     * one from a `@this` tag (`Flags.REPARSED`), positioned at the tag name and with a missing name
     * (`NewIdentifier("this")` has no range). In a `@callback` it's positioned at the tag and has the tag's text as
     * its name (`thisIdent.Loc = thisTag.Loc`).
     */
    readonly thisParam: ParamId,
    readonly ret: TypeNodeId,
    readonly body: FnBody,
    /** The `(` of the parameters, or the `=>` of an arrow function. */
    readonly anchor: u32,
    /**
     * Position of its first token, including decorators and modifiers. For a method or an accessor, the member's first
     * token.
     */
    readonly start: u32,
    /** Position of the first token of the ECMAScript production: `async` if written, else `function`, `get`, `set`, `*` or the key. */
    readonly textStart: u32,
    /** Its code is strict mode code. `File.set_strict` and `File.reset_strict` change it. */
    readonly isStrict: boolean,
    /** The same as far as the file's own syntax says: a `"use strict"` directive of it, of a function around it or of the file, a class around it, or a module declaration in the file. */
    readonly isStrictBySyntax: boolean,
  ) {}

  withIsStrict(value: boolean): Func {
    "use inline";
    return new Func(
      this.kind,
      this.flags,
      this.name,
      this.namePos,
      this.typeParams,
      this.params,
      this.thisParam,
      this.ret,
      this.body,
      this.anchor,
      this.start,
      this.textStart,
      /* isStrict */ value,
      this.isStrictBySyntax,
    );
  }

  withIsStrictBySyntax(value: boolean): Func {
    "use inline";
    return new Func(
      this.kind,
      this.flags,
      this.name,
      this.namePos,
      this.typeParams,
      this.params,
      this.thisParam,
      this.ret,
      this.body,
      this.anchor,
      this.start,
      this.textStart,
      this.isStrict,
      /* isStrictBySyntax */ value,
    );
  }

  withTextStart(value: u32): Func {
    "use inline";
    return new Func(
      this.kind,
      this.flags,
      this.name,
      this.namePos,
      this.typeParams,
      this.params,
      this.thisParam,
      this.ret,
      this.body,
      this.anchor,
      this.start,
      /* textStart */ value,
      this.isStrict,
      this.isStrictBySyntax,
    );
  }

  withTypeParams(value: Span<TypeParamId>): Func {
    "use inline";
    return new Func(
      this.kind,
      this.flags,
      this.name,
      this.namePos,
      /* typeParams */ value,
      this.params,
      this.thisParam,
      this.ret,
      this.body,
      this.anchor,
      this.start,
      this.textStart,
      this.isStrict,
      this.isStrictBySyntax,
    );
  }

  withThisParam(value: ParamId): Func {
    "use inline";
    return new Func(
      this.kind,
      this.flags,
      this.name,
      this.namePos,
      this.typeParams,
      this.params,
      /* thisParam */ value,
      this.ret,
      this.body,
      this.anchor,
      this.start,
      this.textStart,
      this.isStrict,
      this.isStrictBySyntax,
    );
  }

  withRet(value: TypeNodeId): Func {
    "use inline";
    return new Func(
      this.kind,
      this.flags,
      this.name,
      this.namePos,
      this.typeParams,
      this.params,
      this.thisParam,
      /* ret */ value,
      this.body,
      this.anchor,
      this.start,
      this.textStart,
      this.isStrict,
      this.isStrictBySyntax,
    );
  }

  withFlags(value: Flags): Func {
    "use inline";
    return new Func(
      this.kind,
      /* flags */ value,
      this.name,
      this.namePos,
      this.typeParams,
      this.params,
      this.thisParam,
      this.ret,
      this.body,
      this.anchor,
      this.start,
      this.textStart,
      this.isStrict,
      this.isStrictBySyntax,
    );
  }

  withBody(value: FnBody): Func {
    "use inline";
    return new Func(
      this.kind,
      this.flags,
      this.name,
      this.namePos,
      this.typeParams,
      this.params,
      this.thisParam,
      this.ret,
      /* body */ value,
      this.anchor,
      this.start,
      this.textStart,
      this.isStrict,
      this.isStrictBySyntax,
    );
  }

  withParams(value: Span<ParamId>): Func {
    "use inline";
    return new Func(
      this.kind,
      this.flags,
      this.name,
      this.namePos,
      this.typeParams,
      /* params */ value,
      this.thisParam,
      this.ret,
      this.body,
      this.anchor,
      this.start,
      this.textStart,
      this.isStrict,
      this.isStrictBySyntax,
    );
  }

  withAnchor(value: u32): Func {
    "use inline";
    return new Func(
      this.kind,
      this.flags,
      this.name,
      this.namePos,
      this.typeParams,
      this.params,
      this.thisParam,
      this.ret,
      this.body,
      /* anchor */ value,
      this.start,
      this.textStart,
      this.isStrict,
      this.isStrictBySyntax,
    );
  }

  withName(value: SemaAtom): Func {
    "use inline";
    return new Func(
      this.kind,
      this.flags,
      /* name */ value,
      this.namePos,
      this.typeParams,
      this.params,
      this.thisParam,
      this.ret,
      this.body,
      this.anchor,
      this.start,
      this.textStart,
      this.isStrict,
      this.isStrictBySyntax,
    );
  }

  withNamePos(value: u32): Func {
    "use inline";
    return new Func(
      this.kind,
      this.flags,
      this.name,
      /* namePos */ value,
      this.typeParams,
      this.params,
      this.thisParam,
      this.ret,
      this.body,
      this.anchor,
      this.start,
      this.textStart,
      this.isStrict,
      this.isStrictBySyntax,
    );
  }

  /** The type annotation of the `this` parameter. */
  thisTy(hir: FileInGrowable): TypeNodeId {
    "use inline";
    const at = this.thisParam;
    const this_ = at < hir.params.length ? hir.params.room[at] : null;
    return this_ !== null ? this_.ty : TYPE_NODE_ID_NONE;
  }

  /** The type annotation of the `this` parameter. */
  thisTy_2(hir: Pinned<FileInInArena>): TypeNodeId {
    "use inline";
    const at = this.thisParam;
    const this_ = at < hir.params.length ? hir.params[at] : null;
    return this_ !== null ? this_.ty : TYPE_NODE_ID_NONE;
  }

  /**
   * `getAccessorThisParameter`: the `this` parameter of an accessor that, counting it, has as many parameters as its
   * kind takes: one for a getter, two for a setter.
   */
  accessorThisParameter(): ParamId {
    "use inline";
    if (this.params.len === bitOf(this.kind !== FnKind.Getter)) return this.thisParam;
    return PARAM_ID_NONE;
  }

  /**
   * `GetSetAccessorValueParameter`: the first parameter, which can be the `this` parameter. `this` is only skipped
   * if it's the first of two. Returns `NONE` if there's no parameter.
   */
  setAccessorValueParameter(): ParamId {
    const fromStart = this.params.start;
    const end = (this.params.start + this.params.len) >>> 0;
    if (fromStart < end) {
      const value = paramIdFrom(fromStart);
      if (paramIdIsNone(this.thisParam) || this.params.len === 1) return value;
    }
    return this.thisParam;
  }

  /** `getEffectiveSetAccessorTypeAnnotationNode` */
  effectiveSetAccessorTypeAnnotationNode(hir: Pinned<FileInInArena>): TypeNodeId {
    "use inline";
    const at = this.setAccessorValueParameter();
    const value = at < hir.params.length ? hir.params[at] : null;
    return value !== null ? value.ty : TYPE_NODE_ID_NONE;
  }
}

export class Param implements Value {
  constructor(
    readonly pat: PatId,
    readonly ty: TypeNodeId,
    readonly default_: ExprId,
    readonly flags: Flags,
    /** Start position, including modifiers and `...`. */
    readonly pos: u32,
    /** `end` is 0 if the parser didn't record it. */
    readonly loc: TextRange,
  ) {}

  withTy(value: TypeNodeId): Param {
    "use inline";
    return new Param(this.pat, /* ty */ value, this.default_, this.flags, this.pos, this.loc);
  }

  withFlags(value: Flags): Param {
    "use inline";
    return new Param(this.pat, this.ty, this.default_, /* flags */ value, this.pos, this.loc);
  }
}

export class TypeParam implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly pos: u32,
    /** Position of its first token: a modifier, or `pos`. */
    readonly start: u32,
    /** `node.End()` */
    readonly end: u32,
    readonly constraint: TypeNodeId,
    readonly default_: TypeNodeId,
    readonly flags: Flags,
    /** `node.Modifiers()` */
    readonly modifiers: Span<ModifierId>,
  ) {}
}

export const enum MemberKind {
  Property,
  Method,
  Getter,
  Setter,
  Constructor,
  CallSignature,
  ConstructSignature,
  IndexSignature,
  StaticBlock,
}

/** A member of a class, an interface or a type literal. */
export class Member implements Value {
  constructor(
    readonly kind: MemberKind,
    /**
     * The name `declareSymbolEx` gives its symbol: the name of `node.Name()`, or `default` for a member with that
     * modifier (`default class: 1`).
     */
    readonly key: PropKey,
    readonly flags: Flags,
    readonly ty: TypeNodeId,
    readonly init: ExprId,
    readonly func: FnId,
    /**
     * `node.Name()`: the `[` of a computed name, or the keyword of a constructor. For a signature without a name it's
     * `start`, and for a static block its `{`.
     */
    readonly namePos: u32,
    /** Position of its first token: a decorator, a modifier, `get`, `set`, `*`, or `namePos`. */
    readonly start: u32,
    /** Includes its `;` or `,`. */
    readonly loc: TextRange,
    /** `node.Modifiers()`. The `static` of `static { }` isn't a modifier. */
    readonly modifiers: Span<ModifierId>,
  ) {}

  withKey(value: PropKey): Member {
    "use inline";
    return new Member(
      this.kind,
      /* key */ value,
      this.flags,
      this.ty,
      this.init,
      this.func,
      this.namePos,
      this.start,
      this.loc,
      this.modifiers,
    );
  }

  withNamePos(value: u32): Member {
    "use inline";
    return new Member(
      this.kind,
      this.key,
      this.flags,
      this.ty,
      this.init,
      this.func,
      /* namePos */ value,
      this.start,
      this.loc,
      this.modifiers,
    );
  }

  withFlags(value: Flags): Member {
    "use inline";
    return new Member(
      this.kind,
      this.key,
      /* flags */ value,
      this.ty,
      this.init,
      this.func,
      this.namePos,
      this.start,
      this.loc,
      this.modifiers,
    );
  }

  withKind(value: MemberKind): Member {
    "use inline";
    return new Member(
      /* kind */ value,
      this.key,
      this.flags,
      this.ty,
      this.init,
      this.func,
      this.namePos,
      this.start,
      this.loc,
      this.modifiers,
    );
  }

  withFunc(value: FnId): Member {
    "use inline";
    return new Member(
      this.kind,
      this.key,
      this.flags,
      this.ty,
      this.init,
      /* func */ value,
      this.namePos,
      this.start,
      this.loc,
      this.modifiers,
    );
  }

  withTy(value: TypeNodeId): Member {
    "use inline";
    return new Member(
      this.kind,
      this.key,
      this.flags,
      /* ty */ value,
      this.init,
      this.func,
      this.namePos,
      this.start,
      this.loc,
      this.modifiers,
    );
  }

  withInit(value: ExprId): Member {
    "use inline";
    return new Member(
      this.kind,
      this.key,
      this.flags,
      this.ty,
      /* init */ value,
      this.func,
      this.namePos,
      this.start,
      this.loc,
      this.modifiers,
    );
  }

  withLoc(value: TextRange): Member {
    "use inline";
    return new Member(
      this.kind,
      this.key,
      this.flags,
      this.ty,
      this.init,
      this.func,
      this.namePos,
      this.start,
      /* loc */ value,
      this.modifiers,
    );
  }

  withModifiers(value: Span<ModifierId>): Member {
    "use inline";
    return new Member(
      this.kind,
      this.key,
      this.flags,
      this.ty,
      this.init,
      this.func,
      this.namePos,
      this.start,
      this.loc,
      /* modifiers */ value,
    );
  }
}

export const enum DecoratorOwnerKind {
  Class,
  Member,
  Param,
}
export type DecoratorOwner =
  | { readonly kind: DecoratorOwnerKind.Class; readonly value: ClassId }
  | { readonly kind: DecoratorOwnerKind.Member; readonly value: MemberId }
  | { readonly kind: DecoratorOwnerKind.Param; readonly value: ParamId };

export class Class implements Value {
  constructor(
    public name: SemaAtom,
    public namePos: u32,
    public flags: Flags,
    public typeParams: Span<TypeParamId>,
    /** `GetExtendsHeritageClauseElement`: the first element of the first `extends` clause. */
    public extends_: ExprId,
    public extendsArgs: IdList<TypeNodeId>,
    /**
     * The other elements of `extends` clauses, which are an error and which the checker never
     * visits: `extends A, B`, `extends A extends B`.
     */
    public otherExtends: IdList<ExprId>,
    public implements_: IdList<TypeNodeId>,
    /**
     * The elements of `implements` clauses after the first, which are an error and which the
     * checker never visits.
     */
    public otherImplements: IdList<TypeNodeId>,
    public members: Span<MemberId>,
    /** Position of its first token, including decorators and modifiers. */
    public start: u32,
    /** Position of `class`. Decorators and modifiers come before it. */
    public textStart: u32,
    /** `node.Modifiers()`. For a declaration, its statement's list. */
    public modifiers: Span<ModifierId>,
  ) {}

  moved(): Class {
    return new Class(
      this.name,
      this.namePos,
      this.flags,
      this.typeParams,
      this.extends_,
      this.extendsArgs,
      this.otherExtends,
      this.implements_,
      this.otherImplements,
      this.members,
      this.start,
      this.textStart,
      this.modifiers,
    );
  }

  become(this: Pinned<Class>, other: Class): void {
    this.name = other.name;
    this.namePos = other.namePos;
    this.flags = other.flags;
    this.typeParams = other.typeParams;
    this.extends_ = other.extends_;
    this.extendsArgs = other.extendsArgs;
    this.otherExtends = other.otherExtends;
    this.implements_ = other.implements_;
    this.otherImplements = other.otherImplements;
    this.members = other.members;
    this.start = other.start;
    this.textStart = other.textStart;
    this.modifiers = other.modifiers;
  }

  copy(): Class {
    return new Class(
      this.name,
      this.namePos,
      this.flags,
      this.typeParams,
      this.extends_,
      this.extendsArgs,
      this.otherExtends,
      this.implements_,
      this.otherImplements,
      this.members,
      this.start,
      this.textStart,
      this.modifiers,
    );
  }
}

export class Interface implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly namePos: u32,
    readonly flags: Flags,
    readonly typeParams: Span<TypeParamId>,
    readonly extends_: IdList<TypeNodeId>,
    /**
     * The elements of its other heritage clauses, which are an error and which the checker never
     * visits: `extends` after the first, and `implements`.
     */
    readonly otherHeritage: IdList<TypeNodeId>,
    readonly members: Span<MemberId>,
    /** The statement node of this declaration. */
    readonly stmt: StmtId,
  ) {}

  withStmt(value: StmtId): Interface {
    "use inline";
    return new Interface(
      this.name,
      this.namePos,
      this.flags,
      this.typeParams,
      this.extends_,
      this.otherHeritage,
      this.members,
      /* stmt */ value,
    );
  }
}

export class Alias implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly namePos: u32,
    readonly flags: Flags,
    readonly typeParams: Span<TypeParamId>,
    readonly ty: TypeNodeId,
    /** The statement node of this declaration. */
    readonly stmt: StmtId,
  ) {}

  withStmt(value: StmtId): Alias {
    "use inline";
    return new Alias(this.name, this.namePos, this.flags, this.typeParams, this.ty, /* stmt */ value);
  }
}

export class Enum implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly namePos: u32,
    readonly flags: Flags,
    readonly members: Span<EnumMemberId>,
    /** The statement node of this declaration. */
    readonly stmt: StmtId,
  ) {}

  withStmt(value: StmtId): Enum {
    "use inline";
    return new Enum(this.name, this.namePos, this.flags, this.members, /* stmt */ value);
  }
}

export class EnumMember implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly nameKind: NameKind,
    /**
     * The `e` of `[e]` (`HasDynamicName`). `name` is `NONE` then. The checker reports such a name
     * as an error and never checks `e`.
     */
    readonly computedName: ExprId,
    readonly init: ExprId,
    readonly pos: u32,
    readonly loc: TextRange,
  ) {}
}

export const enum ModuleNameKind {
  /** `namespace N` */
  Ident,
  /** `declare module "m"` */
  String,
  /** `declare global` */
  Global,
}
export type ModuleName =
  | { readonly kind: ModuleNameKind.Ident; readonly value: SemaAtom }
  | { readonly kind: ModuleNameKind.String; readonly value: SemaAtom }
  | { readonly kind: ModuleNameKind.Global };

export class Module implements Value {
  constructor(
    readonly name: ModuleName,
    readonly namePos: u32,
    readonly flags: Flags,
    readonly body: IdList<StmtId>,
    /** `declare module "m";` has none. */
    readonly hasBody: boolean,
    /**
     * `ModuleDeclaration.Keyword` is `module`. The `b` of `module a.b` has the same value as the
     * `a`.
     */
    readonly specifiesModule: boolean,
    /** `bun run` drops the declaration, so it makes no object. See `FileIn::erases_namespace`. */
    readonly isErased: boolean,
    /** The statement node of this declaration. */
    readonly stmt: StmtId,
  ) {}

  withStmt(value: StmtId): Module {
    "use inline";
    return new Module(this.name, this.namePos, this.flags, this.body, this.hasBody, this.specifiesModule, this.isErased, /* stmt */ value);
  }

  withBody(value: IdList<StmtId>): Module {
    "use inline";
    return new Module(this.name, this.namePos, this.flags, /* body */ value, this.hasBody, this.specifiesModule, this.isErased, this.stmt);
  }
}

export function resolutionModeHash_2272(self: ResolutionMode, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

/** `core.ResolutionMode`. `null` means unspecified, so the file and the syntax determine it. */
export const enum ResolutionMode {
  None,
  Import,
  Require,
}

export const enum SpecifierKind {
  /** `import x from "m"`, `export x from "m"` */
  Import,
  /** `import x = require("m")` */
  Require,
  /** `import "m"` */
  SideEffect,
  /** `import("m").T` */
  ImportType,
  /** `import("m")` */
  ImportCall,
  /** `require("m")`, in JavaScript */
  RequireCall,
}

/** True if it's the argument of a call expression. */
export function specifierKindIsCall(self: SpecifierKind): boolean {
  "use inline";
  if (self === SpecifierKind.ImportCall || self === SpecifierKind.RequireCall) return true;
  return false;
}

/** `ForEachDynamicImportOrRequireCall`: in `file.Imports()` these come after the statements' specifiers. */
export function specifierKindIsDynamic(self: SpecifierKind): boolean {
  "use inline";
  return specifierKindIsCall(self) || self === SpecifierKind.ImportType;
}

export class SpecifierUse implements Value {
  constructor(
    readonly spec: SemaAtom,
    readonly pos: u32,
    readonly kind: SpecifierKind,
    /**
     * `getModeForUsageLocation`: the value of `resolution-mode` where it applies, which is after `import type` and
     * `export type`, and in the import type `import("m", { with: { .. } })`.
     */
    readonly mode: ResolutionMode,
  ) {}
}

export class Import implements Value {
  constructor(
    readonly spec: SemaAtom,
    readonly default_: SemaAtom,
    readonly defaultPos: u32,
    readonly namespace: SemaAtom,
    readonly namespacePos: u32,
    /** Position of the token after `import`: the first token of the import clause. */
    readonly clauseStart: u32,
    /** `importClause.End()` */
    readonly clauseEnd: u32,
    /** Position of the `*` of `* as namespace`. */
    readonly namespaceStart: u32,
    readonly named: Span<ImportSpecId>,
    /** `importClause.NamedBindings` is a `NamedImports`. `named` can still be empty. */
    readonly hasNamedImports: boolean,
    readonly typeOnly: boolean,
    /** `importClause.PhaseModifier` is `defer`. */
    readonly isDeferred: boolean,
    /** As in `SpecifierUse`. */
    readonly mode: ResolutionMode,
    /** The statement node of this declaration. */
    readonly stmt: StmtId,
    /** The `Object` of `with { .. }`. `NONE` if there is none. */
    readonly attributes: ExprId,
    /**
     * A rewrite has turned the statement into `const <loaded_as> = await import(spec)` and kept the declaration for its types alone. What names one of its
     * names at run time and does not spell it reads the name from that variable. `NONE` in what the parser makes.
     */
    readonly loadedAs: SemaAtom,
  ) {}

  withStmt(value: StmtId): Import {
    "use inline";
    return new Import(
      this.spec,
      this.default_,
      this.defaultPos,
      this.namespace,
      this.namespacePos,
      this.clauseStart,
      this.clauseEnd,
      this.namespaceStart,
      this.named,
      this.hasNamedImports,
      this.typeOnly,
      this.isDeferred,
      this.mode,
      /* stmt */ value,
      this.attributes,
      this.loadedAs,
    );
  }

  withLoadedAs(value: SemaAtom): Import {
    "use inline";
    return new Import(
      this.spec,
      this.default_,
      this.defaultPos,
      this.namespace,
      this.namespacePos,
      this.clauseStart,
      this.clauseEnd,
      this.namespaceStart,
      this.named,
      this.hasNamedImports,
      this.typeOnly,
      this.isDeferred,
      this.mode,
      this.stmt,
      this.attributes,
      /* loadedAs */ value,
    );
  }

  withNamed(value: Span<ImportSpecId>): Import {
    "use inline";
    return new Import(
      this.spec,
      this.default_,
      this.defaultPos,
      this.namespace,
      this.namespacePos,
      this.clauseStart,
      this.clauseEnd,
      this.namespaceStart,
      /* named */ value,
      this.hasNamedImports,
      this.typeOnly,
      this.isDeferred,
      this.mode,
      this.stmt,
      this.attributes,
      this.loadedAs,
    );
  }

  withTypeOnly(value: boolean): Import {
    "use inline";
    return new Import(
      this.spec,
      this.default_,
      this.defaultPos,
      this.namespace,
      this.namespacePos,
      this.clauseStart,
      this.clauseEnd,
      this.namespaceStart,
      this.named,
      this.hasNamedImports,
      /* typeOnly */ value,
      this.isDeferred,
      this.mode,
      this.stmt,
      this.attributes,
      this.loadedAs,
    );
  }

  withDefault(value: SemaAtom): Import {
    "use inline";
    return new Import(
      this.spec,
      /* default_ */ value,
      this.defaultPos,
      this.namespace,
      this.namespacePos,
      this.clauseStart,
      this.clauseEnd,
      this.namespaceStart,
      this.named,
      this.hasNamedImports,
      this.typeOnly,
      this.isDeferred,
      this.mode,
      this.stmt,
      this.attributes,
      this.loadedAs,
    );
  }
}

export class ImportSpec implements Value {
  constructor(
    /** Position of its first token: `type`, or `importedPos`. */
    readonly start: u32,
    readonly imported: SemaAtom,
    readonly local: SemaAtom,
    /** Position of `local`. */
    readonly pos: u32,
    readonly typeOnly: boolean,
    readonly importedPos: u32,
    /** `node.End()` */
    readonly end: u32,
    /** `node.Parent.Parent.Parent` */
    readonly import_: ImportId,
  ) {}

  withImport(value: ImportId): ImportSpec {
    "use inline";
    return new ImportSpec(this.start, this.imported, this.local, this.pos, this.typeOnly, this.importedPos, this.end, /* import_ */ value);
  }

  withTypeOnly(value: boolean): ImportSpec {
    "use inline";
    return new ImportSpec(this.start, this.imported, this.local, this.pos, /* typeOnly */ value, this.importedPos, this.end, this.import_);
  }

  /** `parseImportSpecifier`: an identifier with empty text replaces a string that isn't followed by `as`. */
  isNameMissing(): boolean {
    "use inline";
    return this.imported === empty && this.importedPos === this.pos;
  }
}

export const enum ImportEqualsTargetKind {
  Require,
  Entity,
}
export type ImportEqualsTarget =
  | { readonly kind: ImportEqualsTargetKind.Require; readonly value: SemaAtom }
  | { readonly kind: ImportEqualsTargetKind.Entity; readonly value: Span<NameId> };

/** The module specifier. `NONE` if this is an entity name, or if the argument of `require` isn't a string literal. */
export function importEqualsTargetSpec(self: ImportEqualsTarget): SemaAtom {
  "use inline";
  if (self.kind === ImportEqualsTargetKind.Require) return self.value;
  return ATOM_NONE;
}

export class ImportEquals implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly namePos: u32,
    readonly target: ImportEqualsTarget,
    /** The `e` of `require(e)` if it isn't a string literal, which is an error. `target` is `Require(NONE)` then. */
    readonly expression: ExprId,
    readonly flags: Flags,
    /** The statement node of this declaration. */
    readonly stmt: StmtId,
  ) {}

  withStmt(value: StmtId): ImportEquals {
    "use inline";
    return new ImportEquals(this.name, this.namePos, this.target, this.expression, this.flags, /* stmt */ value);
  }
}

export class Export implements Value {
  constructor(
    /** `NONE` without `from`, and after `from` if it isn't a string literal. */
    readonly spec: SemaAtom,
    /** `node.ModuleSpecifier != nil`: it has `from`. */
    readonly hasModuleSpecifier: boolean,
    readonly items: Span<ExportSpecId>,
    readonly typeOnly: boolean,
    /** As in `SpecifierUse`. */
    readonly mode: ResolutionMode,
    /** The statement node of this declaration. */
    readonly stmt: StmtId,
    /** The `Object` of `with { .. }`. `NONE` if there is none. */
    readonly attributes: ExprId,
  ) {}

  withStmt(value: StmtId): Export {
    "use inline";
    return new Export(this.spec, this.hasModuleSpecifier, this.items, this.typeOnly, this.mode, /* stmt */ value, this.attributes);
  }
}

export class ExportSpec implements Value {
  constructor(
    /** Position of its first token: `type`, or `localPos`. */
    readonly start: u32,
    readonly local: SemaAtom,
    readonly exported: SemaAtom,
    /** Position of `exported`. */
    readonly pos: u32,
    readonly typeOnly: boolean,
    readonly localPos: u32,
    /** `node.End()` */
    readonly end: u32,
    /** `node.Parent.Parent` */
    readonly export_: ExportId,
  ) {}

  withLocal(value: SemaAtom): ExportSpec {
    "use inline";
    return new ExportSpec(this.start, /* local */ value, this.exported, this.pos, this.typeOnly, this.localPos, this.end, this.export_);
  }
}

export const enum Keyword {
  Any,
  Unknown,
  Never,
  Void,
  Undefined,
  Null,
  String,
  Number,
  Boolean,
  BigInt,
  Symbol,
  Object,
  This,
  Intrinsic,
}

/** `TokenToString` */
export function keywordText(self: Keyword): Bytes {
  switch (self) {
    case Keyword.Any:
      return letters("any");
    case Keyword.Unknown:
      return letters("unknown");
    case Keyword.Never:
      return letters("never");
    case Keyword.Void:
      return letters("void");
    case Keyword.Undefined:
      return letters("undefined");
    case Keyword.Null:
      return letters("null");
    case Keyword.String:
      return letters("string");
    case Keyword.Number:
      return letters("number");
    case Keyword.Boolean:
      return letters("boolean");
    case Keyword.BigInt:
      return letters("bigint");
    case Keyword.Symbol:
      return letters("symbol");
    case Keyword.Object:
      return letters("object");
    case Keyword.This:
      return letters("this");
    default:
      return letters("intrinsic");
  }
}

export class TypeNode implements Value {
  constructor(
    readonly kind: TypeNodeKind,
    readonly pos: u32,
    /** `node.End()`, excluding enclosing parentheses. */
    readonly end: u32,
  ) {}
}

export const enum MappedModifier {
  None,
  Add,
  Remove,
}

export class Mapped implements Value {
  constructor(
    readonly param: TypeParamId,
    readonly nameTy: TypeNodeId,
    readonly ty: TypeNodeId,
    readonly readonly: MappedModifier,
    readonly optional: MappedModifier,
    /** `ReadonlyToken` is `+`: `+readonly`. It means the same as `readonly`. */
    readonly isReadonlyWithPlus: boolean,
    /** `QuestionToken` is `+`: `+?` */
    readonly isOptionalWithPlus: boolean,
    /** The members after `[K in T]: X`, which are an error and which the checker never visits. */
    readonly members: Span<MemberId>,
  ) {}

  /** `ReadonlyToken` as the node builder prints it. It copies the declaration's token. */
  readonlyText(): Bytes {
    "use inline";
    switch (this.readonly) {
      case MappedModifier.None:
        return NOTHING;
      case MappedModifier.Add:
        if (this.isReadonlyWithPlus) return letters("+readonly ");
        return letters("readonly ");
      default:
        return letters("-readonly ");
    }
  }

  /** `QuestionToken`, likewise. */
  questionText(): Bytes {
    "use inline";
    switch (this.optional) {
      case MappedModifier.None:
        return NOTHING;
      case MappedModifier.Add:
        if (this.isOptionalWithPlus) return letters("+?");
        return letters("?");
      default:
        return letters("-?");
    }
  }
}

/**
 * An `Identifier` of an entity name that isn't an expression: part of `A.B.C` in a type reference, in a heritage
 * clause, after `import("m")`, or in `import x = A.B.C`. The names of one entity name are contiguous.
 */
export class Name implements Value {
  constructor(
    readonly text: SemaAtom,
    /** Its position. The top bit is set if it's preceded by a name and a dot. */
    readonly packedPos: u32,
  ) {}

  withPackedPos(value: u32): Name {
    "use inline";
    return new Name(this.text, value);
  }

  pos(): u32 {
    return this.packedPos & ~NAME_QUALIFIED;
  }

  /** True if it's the `Right` of a `QualifiedName`. */
  isQualified(): boolean {
    return (this.packedPos & NAME_QUALIFIED) !== 0;
  }
}

export const NAME_QUALIFIED: u32 = (1 << 31) >>> 0;

/** `Type.Kind` of a `NamedTupleMember`. */
export const enum TupleMemberType {
  /** `name: T` */
  Plain,
  /** `name: ...T`, a `RestType`, which is an error (`checkNamedTupleMember`). */
  Rest,
  /** `name: T?`, an `OptionalType`, which is an error too. */
  Optional,
}

export class TupleElem implements Value {
  constructor(
    readonly ty: TypeNodeId,
    /**
     * `T` as written. It equals `ty`, except in a `NamedTupleMember` that is an error, where `ty` is the element's
     * effective type: `T | undefined` for `name: T?`, and the element type of an array type `T` for `name: ...T` and
     * `...name?: T`.
     */
    readonly written: TypeNodeId,
    readonly memberType: TupleMemberType,
    readonly name: SemaAtom,
    readonly optional: boolean,
    readonly rest: boolean,
    /** It starts with `...`. `...name?: T` does but isn't `rest` (`getTupleElementFlags`). */
    readonly hasDots: boolean,
    /** Position of its first token: the `...`, the name, or the type. */
    readonly start: u32,
    /** `node.End()` */
    readonly end: u32,
  ) {}

  withName(value: SemaAtom): TupleElem {
    "use inline";
    return new TupleElem(
      this.ty,
      this.written,
      this.memberType,
      /* name */ value,
      this.optional,
      this.rest,
      this.hasDots,
      this.start,
      this.end,
    );
  }

  withOptional(value: boolean): TupleElem {
    "use inline";
    return new TupleElem(
      this.ty,
      this.written,
      this.memberType,
      this.name,
      /* optional */ value,
      this.rest,
      this.hasDots,
      this.start,
      this.end,
    );
  }

  withTy(value: TypeNodeId): TupleElem {
    "use inline";
    return new TupleElem(
      /* ty */ value,
      this.written,
      this.memberType,
      this.name,
      this.optional,
      this.rest,
      this.hasDots,
      this.start,
      this.end,
    );
  }

  withWritten(value: TypeNodeId): TupleElem {
    "use inline";
    return new TupleElem(
      this.ty,
      /* written */ value,
      this.memberType,
      this.name,
      this.optional,
      this.rest,
      this.hasDots,
      this.start,
      this.end,
    );
  }

  withEnd(value: u32): TupleElem {
    "use inline";
    return new TupleElem(
      this.ty,
      this.written,
      this.memberType,
      this.name,
      this.optional,
      this.rest,
      this.hasDots,
      this.start,
      /* end */ value,
    );
  }

  withMemberType(value: TupleMemberType): TupleElem {
    "use inline";
    return new TupleElem(
      this.ty,
      this.written,
      /* memberType */ value,
      this.name,
      this.optional,
      this.rest,
      this.hasDots,
      this.start,
      this.end,
    );
  }

  withRest(value: boolean): TupleElem {
    "use inline";
    return new TupleElem(
      this.ty,
      this.written,
      this.memberType,
      this.name,
      this.optional,
      /* rest */ value,
      this.hasDots,
      this.start,
      this.end,
    );
  }
}

/** `Attributes` of an `ImportTypeNode`, by their `Token`. */
export const enum ImportAttributesToken {
  /** `Attributes == nil` */
  None,
  /** `{ with: { .. } }`, or any other token instead of `with`, which is an error. */
  With,
  /** `{ assert: { .. } }` */
  Assert,
}

export const enum JSDocTypeKind {
  /** `?T`, `T?`: a `JSDocNullableType` */
  Nullable,
  /** `!T`, `T!`: a `JSDocNonNullableType` */
  NonNullable,
  /** `T=`: a `JSDocOptionalType`. Only in a comment. */
  Optional,
  /** `...T`: a `JSDocVariadicType`. Only in a comment. */
  Variadic,
}

export const enum TypeNodeKindTag {
  /** Syntax the type parser failed on. */
  Error,
  /**
   * An element of an interface's heritage clause, or of a class's `implements` clause, whose expression isn't an
   * entity name, which is an error: `extends f()<Args>`.
   */
  Heritage,
  Keyword,
  /** `A.B.C<Args>` */
  Ref,
  StringLit,
  /** An index into `File.numbers`. */
  NumberLit,
  BigIntLit,
  BoolLit,
  Template,
  Array,
  Tuple,
  Union,
  Intersection,
  Fn,
  Object,
  Cond,
  Infer,
  Mapped,
  IndexedAccess,
  Keyof,
  Readonly,
  UniqueSymbol,
  /** `unique T`, where `T` isn't the keyword `symbol`, which is an error. */
  Unique,
  JSDoc,
  /**
   * `typeof a.b.c<Args>`. `expr` is `name` as an expression, because its type at that position depends on narrowing
   * by the preceding tests.
   */
  Typeof,
  /** `import("spec").A.B<Args>`, `typeof import("spec")` */
  Import,
  /** `x is T`, `asserts x`, `asserts x is T`, `this is T`. `param` is `this` for the last. */
  Predicate,
}
export type TypeNodeKind =
  | { readonly kind: TypeNodeKindTag.Error }
  | { readonly kind: TypeNodeKindTag.Heritage; readonly expr: ExprId; readonly args: IdList<TypeNodeId> }
  | { readonly kind: TypeNodeKindTag.Keyword; readonly value: Keyword }
  | { readonly kind: TypeNodeKindTag.Ref; readonly name: Span<NameId>; readonly args: IdList<TypeNodeId> }
  | { readonly kind: TypeNodeKindTag.StringLit; readonly value: SemaAtom }
  | { readonly kind: TypeNodeKindTag.NumberLit; readonly value: u32 }
  | { readonly kind: TypeNodeKindTag.BigIntLit; readonly text: SemaAtom; readonly negative: boolean }
  | { readonly kind: TypeNodeKindTag.BoolLit; readonly value: boolean }
  | { readonly kind: TypeNodeKindTag.Template; readonly types: IdList<TypeNodeId>; readonly texts: IdList<SemaAtom> }
  | { readonly kind: TypeNodeKindTag.Array; readonly value: TypeNodeId }
  | { readonly kind: TypeNodeKindTag.Tuple; readonly value: Span<TupleElemId> }
  | { readonly kind: TypeNodeKindTag.Union; readonly value: IdList<TypeNodeId> }
  | { readonly kind: TypeNodeKindTag.Intersection; readonly value: IdList<TypeNodeId> }
  | { readonly kind: TypeNodeKindTag.Fn; readonly value: FnId }
  | { readonly kind: TypeNodeKindTag.Object; readonly value: Span<MemberId> }
  | {
      readonly kind: TypeNodeKindTag.Cond;
      readonly check_: TypeNodeId;
      readonly extends_: TypeNodeId;
      readonly yes: TypeNodeId;
      readonly no: TypeNodeId;
    }
  | { readonly kind: TypeNodeKindTag.Infer; readonly value: TypeParamId }
  | { readonly kind: TypeNodeKindTag.Mapped; readonly value: MappedId }
  | { readonly kind: TypeNodeKindTag.IndexedAccess; readonly obj: TypeNodeId; readonly index: TypeNodeId }
  | { readonly kind: TypeNodeKindTag.Keyof; readonly value: TypeNodeId }
  | { readonly kind: TypeNodeKindTag.Readonly; readonly value: TypeNodeId }
  | { readonly kind: TypeNodeKindTag.UniqueSymbol }
  | { readonly kind: TypeNodeKindTag.Unique; readonly value: TypeNodeId }
  | { readonly kind: TypeNodeKindTag.JSDoc; readonly ty: TypeNodeId; readonly what: JSDocTypeKind; readonly isPostfix: boolean }
  | {
      readonly kind: TypeNodeKindTag.Typeof;
      readonly name: Span<NameId>;
      readonly args: IdList<TypeNodeId>;
      readonly hasTypeArguments: boolean;
      readonly expr: ExprId;
    }
  | {
      readonly kind: TypeNodeKindTag.Import;
      readonly spec: SemaAtom;
      readonly name: Span<NameId>;
      readonly args: IdList<TypeNodeId>;
      readonly isTypeof: boolean;
      readonly mode: ResolutionMode;
      readonly attributes: ImportAttributesToken;
    }
  | { readonly kind: TypeNodeKindTag.Predicate; readonly param: SemaAtom; readonly ty: TypeNodeId; readonly asserts: boolean };

export function jsDocTypeOwnerCmp(self: JsDocTypeOwner, other: JsDocTypeOwner): int {
  if (self.kind === JsDocTypeOwnerKind.Fn && other.kind === JsDocTypeOwnerKind.Fn) {
    const self0 = self.value;
    const arg10 = other.value;
    return fnIdCmp(self0, arg10);
  }
  if (self.kind === JsDocTypeOwnerKind.Prop && other.kind === JsDocTypeOwnerKind.Prop) {
    const self0 = self.value;
    const arg10 = other.value;
    return propIdCmp(self0, arg10);
  }
  if (self.kind === JsDocTypeOwnerKind.Assign && other.kind === JsDocTypeOwnerKind.Assign) {
    const self0 = self.value;
    const arg10 = other.value;
    return exprIdCmp(self0, arg10);
  }
  if (self.kind === JsDocTypeOwnerKind.Export && other.kind === JsDocTypeOwnerKind.Export) {
    const self0 = self.value;
    const arg10 = other.value;
    return stmtIdCmp(self0, arg10);
  }
  return orderOf(self.kind, other.kind);
}

/** The target of a JSDoc `@type` tag, where the HIR has no field for a type. */
export const enum JsDocTypeOwnerKind {
  /** `FullSignature`: the type of the whole function. */
  Fn,
  /** A property of an object literal: `name: value`, or `name` by itself. */
  Prop,
  /** An assignment that declares something (`GetAssignmentDeclarationKind`). */
  Assign,
  /** `export default e`, `export = e` */
  Export,
}
export type JsDocTypeOwner =
  | { readonly kind: JsDocTypeOwnerKind.Fn; readonly value: FnId }
  | { readonly kind: JsDocTypeOwnerKind.Prop; readonly value: PropId }
  | { readonly kind: JsDocTypeOwnerKind.Assign; readonly value: ExprId }
  | { readonly kind: JsDocTypeOwnerKind.Export; readonly value: StmtId };

export const enum ReferenceKind {
  Path,
  Types,
  Lib,
}

export const enum FileKind {
  Ts,
  Tsx,
  /** `.d.ts`, `.d.mts`, `.d.cts`, `.d.*.ts` */
  Declaration,
  Json,
}

/** `/* @jsxRuntime classic * /`, `/* @jsx h * /`, `/* @jsxImportSource preact * /` */
export class JsxPragmas implements Value {
  constructor(
    /** `Some(true)`: classic. `Some(false)`: automatic. */
    public classic: boolean | null,
    /** `@jsxRuntime react-jsxdev`: `Some(true)`. `@jsxRuntime react-jsx`: `Some(false)`. Only `bun run` reads the two. */
    public isDevelopment: boolean | null,
    public factory: SemaAtom,
    /** `@jsxFrag` */
    public fragmentFactory: SemaAtom,
    public importSource: SemaAtom,
  ) {}

  copy(): JsxPragmas {
    return new JsxPragmas(this.classic, this.isDevelopment, this.factory, this.fragmentFactory, this.importSource);
  }

  moved(): JsxPragmas {
    return new JsxPragmas(this.classic, this.isDevelopment, this.factory, this.fragmentFactory, this.importSource);
  }

  become(this: Pinned<JsxPragmas>, other: JsxPragmas): void {
    this.classic = other.classic;
    this.isDevelopment = other.isDevelopment;
    this.factory = other.factory;
    this.fragmentFactory = other.fragmentFactory;
    this.importSource = other.importSource;
  }

  equals(this: Pinned<JsxPragmas>, jsxPragmas: Pinned<JsxPragmas>): boolean {
    return (
      this.classic === jsxPragmas.classic &&
      this.isDevelopment === jsxPragmas.isDevelopment &&
      this.factory === jsxPragmas.factory &&
      this.fragmentFactory === jsxPragmas.fragmentFactory &&
      this.importSource === jsxPragmas.importSource
    );
  }

  static default(): JsxPragmas {
    return new JsxPragmas(
      /* classic */ null,
      /* isDevelopment */ null,
      /* factory */ ATOM_NONE,
      /* fragmentFactory */ ATOM_NONE,
      /* importSource */ ATOM_NONE,
    );
  }
}

/** A `//` or `/* * /` comment. Its index in `File.comments` is its id. */
export class Comment implements Value {
  constructor(
    readonly pos: u32,
    readonly end: u32,
    /** End of the previous token, or 0 if the comment comes before the first token. */
    readonly prevTokenEnd: u32,
    /** Start of the next token, or the length of the text if the comment comes after the last token. */
    readonly nextTokenStart: u32,
    /** `/* * /` instead of `//`. */
    readonly isBlock: boolean,
    /** A block comment that spans more than one line. */
    readonly isMultiline: boolean,
    /**
     * There's a line break between the comment and the token or comment before it, or nothing but whitespace before it
     * in the file.
     */
    readonly hasNewlineBefore: boolean,
    /** There's a line break between the comment and the token or comment after it. Always true for a `//` comment. */
    readonly hasNewlineAfter: boolean,
    /**
     * The smallest node that contains the comment. `null` at the top level of the file. This and the next two fields
     * are only filled in if the parser was asked to attach comments.
     */
    readonly enclosingNode: NodeOrName,
    /** The closest child of `enclosingNode` that ends before the comment. */
    readonly precedingNode: NodeOrName,
    /** The closest child of `enclosingNode` that starts after the comment. */
    readonly followingNode: NodeOrName,
  ) {}

  withEnclosingNode(value: NodeOrName): Comment {
    "use inline";
    return new Comment(
      this.pos,
      this.end,
      this.prevTokenEnd,
      this.nextTokenStart,
      this.isBlock,
      this.isMultiline,
      this.hasNewlineBefore,
      this.hasNewlineAfter,
      /* enclosingNode */ value,
      this.precedingNode,
      this.followingNode,
    );
  }

  withPrecedingNode(value: NodeOrName): Comment {
    "use inline";
    return new Comment(
      this.pos,
      this.end,
      this.prevTokenEnd,
      this.nextTokenStart,
      this.isBlock,
      this.isMultiline,
      this.hasNewlineBefore,
      this.hasNewlineAfter,
      this.enclosingNode,
      /* precedingNode */ value,
      this.followingNode,
    );
  }

  withFollowingNode(value: NodeOrName): Comment {
    "use inline";
    return new Comment(
      this.pos,
      this.end,
      this.prevTokenEnd,
      this.nextTokenStart,
      this.isBlock,
      this.isMultiline,
      this.hasNewlineBefore,
      this.hasNewlineAfter,
      this.enclosingNode,
      this.precedingNode,
      /* followingNode */ value,
    );
  }

  withNextTokenStart(value: u32): Comment {
    "use inline";
    return new Comment(
      this.pos,
      this.end,
      this.prevTokenEnd,
      /* nextTokenStart */ value,
      this.isBlock,
      this.isMultiline,
      this.hasNewlineBefore,
      this.hasNewlineAfter,
      this.enclosingNode,
      this.precedingNode,
      this.followingNode,
    );
  }

  withHasNewlineAfter(value: boolean): Comment {
    "use inline";
    return new Comment(
      this.pos,
      this.end,
      this.prevTokenEnd,
      this.nextTokenStart,
      this.isBlock,
      this.isMultiline,
      this.hasNewlineBefore,
      /* hasNewlineAfter */ value,
      this.enclosingNode,
      this.precedingNode,
      this.followingNode,
    );
  }
}

export function nodeOrNameDefault(): NodeOrName {
  return { kind: NodeOrNameKind.None };
}

export const enum NodeOrNameKind {
  None,
  Node,
  /**
   * An identifier or a literal key, given by its start offset. The HIR stores names as fields of nodes. In ESTree
   * they are nodes themselves.
   */
  Name,
}
export type NodeOrName =
  | { readonly kind: NodeOrNameKind.None }
  | { readonly kind: NodeOrNameKind.Node; readonly value: NodeData }
  | { readonly kind: NodeOrNameKind.Name; readonly value: u32 };

/** A node with `NodeFlagsHasJSDoc`. */
export class JsDocHost implements Value {
  constructor(
    /** The position of its first token. */
    readonly token: u32,
    /** From the start of the first of its JSDoc comments to the end of the last. */
    readonly comments: TextRange,
    /** The position of the name of its first `@satisfies` tag, or `u32::MAX` if it has none. */
    readonly firstSatisfiesTag: u32,
  ) {}
}

/**
 * `// bun-ignore TS100064` silences warnings of `bun compile` on one line.
 * Not `@bun-ignore`: a first line that begins with `// @bun` says that Bun has transpiled the file already.
 */
export const IGNORE_COMMENT_MARKER: Bytes = bytesOf("bun-ignore");

/** `ast.CommentDirective` */
export class CommentDirective implements Value {
  constructor(
    /** `Loc`. For a `/* * /` comment it starts at the start of the comment's last line. */
    readonly start: u32,
    readonly end: u32,
    readonly kind: CommentDirectiveKind,
  ) {}
}

export const enum CommentDirectiveKind {
  /** `@ts-expect-error` */
  ExpectError,
  /** `@ts-ignore` */
  Ignore,
}

export function otherValuesCmp(self: OtherValues, other: OtherValues): int {
  return orderOf(self, other);
}

/** What a value may be besides the `require` that a way through the text leads to, and besides nothing at all. */
export const enum OtherValues {
  None,
  /** `flag && made` is `flag` where that is falsy. */
  Falsy,
  /** `given || require` */
  Any,
}

/** `import { export } from "specifier"` binds the `require` of the file at `path`. */
export class ImportedRequire implements Value {
  constructor(
    readonly specifier: SemaAtom,
    readonly export_: SemaAtom,
    readonly path: SemaAtom,
    /** `createRequire` made it for that file. Otherwise it is the file's own. */
    readonly isMade: boolean,
    /** Of what the export holds. */
    readonly otherValues: OtherValues,
  ) {}

  equals(importedRequire: ImportedRequire): boolean {
    return (
      this.specifier === importedRequire.specifier &&
      this.export_ === importedRequire.export_ &&
      this.path === importedRequire.path &&
      this.isMade === importedRequire.isMade &&
      this.otherValues === importedRequire.otherValues
    );
  }

  static firstPlace(specifier: SemaAtom, export_: SemaAtom, placeCount: usize): usize {
    "use inline";
    const names: u64 = wrapU64(u64(specifier) << 32n) | u64(export_);
    return (int(wrapU64(names * 0x9e3779b97f4a7c15n) >> 32n) & (placeCount - 1)) >>> 0;
  }

  static hashByNames(imported: Lasting<ImportedRequire[]>): Vec<u32> {
    const places = pinned(vecOf<u32>(filled<u32>(nextPowerOfTwo(imported.length * 2), 0)));
    for (let index = 0; index < imported.length; index++) {
      const it = imported[index];
      let place: usize = ImportedRequire.firstPlace(it.specifier, it.export_, places.length);
      for (;;) {
        const placesPlace = places.room[place];
        if (placesPlace < 1) break;
        const earlier = placesPlace - 1;
        const importedEarlier = imported[earlier];
        if (importedEarlier.specifier === it.specifier && importedEarlier.export_ === it.export_) break;
        place = (place + 1) & (places.length - 1);
      }
      if (places.room[place] === 0) places.room[place] = ((index >>> 0) + 1) >>> 0;
    }
    return places.moved();
  }

  static findByNames(
    imported: Lasting<ImportedRequire[]>,
    places: Lasting<u32[]>,
    specifier: SemaAtom,
    export_: SemaAtom,
  ): ImportedRequire | null {
    if (places.length === 0) return imported.find(item => item.specifier === specifier && item.export_ === export_) ?? null;
    let place: usize = ImportedRequire.firstPlace(specifier, export_, places.length);
    for (;;) {
      const placesPlace = places[place];
      if (placesPlace < 1) return null;
      const found = imported[placesPlace - 1];
      if (found.specifier === specifier && found.export_ === export_) return found;
      place = (place + 1) & (places.length - 1);
    }
  }
}

/**
 * What code reads through the import statement `import`: the export `export` of the file that the statement names, or, with a
 * `member`, that member of the namespace object which `export` holds. `export` is `NONE` for the name behind `* as`.
 */
export class ImportedName implements Value {
  constructor(
    readonly import_: ImportId,
    readonly export_: SemaAtom,
    readonly member: SemaAtom,
  ) {}

  equals(importedName: ImportedName): boolean {
    return this.import_ === importedName.import_ && this.export_ === importedName.export_ && this.member === importedName.member;
  }

  eq(other: ImportedName): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    "use inline";
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    u32Hash(this.import_, state);
    u32Hash(this.export_, state);
    u32Hash(this.member, state);
  }
}

/** The name holds `value` from the moment it is initialized. */
export class ImportedConstant implements Value {
  constructor(
    readonly name: ImportedName,
    readonly value: Constant,
  ) {}
}

/**
 * The export `export` of the module that the file writes as `specifier` is a function that writes, moves or removes the file which its argument at `place` names,
 * between `start` and `end`. `start` may be written from the folder of the file that calls it.
 */
export class ImportedFileChanger implements Value {
  constructor(
    readonly specifier: SemaAtom,
    readonly export_: SemaAtom,
    readonly place: u32,
    readonly reachesBelow: boolean,
    readonly start: SemaAtom,
    readonly end: SemaAtom,
    readonly startsAtOwnDirectory: boolean,
  ) {}

  equals(importedFileChanger: ImportedFileChanger): boolean {
    return (
      this.specifier === importedFileChanger.specifier &&
      this.export_ === importedFileChanger.export_ &&
      this.place === importedFileChanger.place &&
      this.reachesBelow === importedFileChanger.reachesBelow &&
      this.start === importedFileChanger.start &&
      this.end === importedFileChanger.end &&
      this.startsAtOwnDirectory === importedFileChanger.startsAtOwnDirectory
    );
  }
}

/** The export `export` of the module that the file writes as `specifier` holds `text`, which may be written from the folder of the file that reads it. */
export class TextOfOtherFile implements Value {
  constructor(
    readonly specifier: SemaAtom,
    readonly export_: SemaAtom,
    readonly text: SemaAtom,
    readonly startsAtOwnDirectory: boolean,
  ) {}

  equals(textOfOtherFile: TextOfOtherFile): boolean {
    return (
      this.specifier === textOfOtherFile.specifier &&
      this.export_ === textOfOtherFile.export_ &&
      this.text === textOfOtherFile.text &&
      this.startsAtOwnDirectory === textOfOtherFile.startsAtOwnDirectory
    );
  }
}

export class TextOfDataFile implements Value {
  constructor(
    readonly specifier: SemaAtom,
    readonly path: SemaAtom,
    readonly text: SemaAtom,
  ) {}

  equals(textOfDataFile: TextOfDataFile): boolean {
    return this.specifier === textOfDataFile.specifier && this.path === textOfDataFile.path && this.text === textOfDataFile.text;
  }
}

export class TextWrittenByLoader implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly text: SemaAtom,
  ) {}
}

export class FunctionWrittenByLoader implements Value {
  constructor(readonly function_: FnId) {}
}

export class ReplacedEvaluation implements Value {
  constructor(readonly expression: ExprId) {}
}

/**
 * `call` evaluates `arguments`, as far as the build can tell, which gives `function`. The functions of a call follow its
 * written arguments. Their texts follow the written text of the file. Set by the loader.
 */
export class KnownEvaluation implements Value {
  constructor(
    readonly call: CallId,
    readonly function_: ExprId,
    /** The text of an eval. The parameters and the body that `Function` takes. */
    readonly arguments_: IdList<SemaAtom>,
    /** Where the text of the function is in the text of the file. */
    readonly start: u32,
    readonly end: u32,
    /** Where the evaluated text begins. The loader writes an arrow function around a direct eval's call. */
    readonly textStart: u32,
    /** `Function` and an indirect eval see the global scope alone. */
    readonly isInGlobalScope: boolean,
    /** An indirect eval. The text is the body of the function, and what the function returns is what the eval returns. */
    readonly isScript: boolean,
  ) {}

  /** The evaluation gives what the function returns. */
  isCalled(): boolean {
    return this.textStart !== this.start;
  }
}

/** How the code of a function sees names that it doesn't declare. */
export const enum GlobalCode {
  /** They are in the global scope. */
  Function,
  /** So are the variables and the functions that it declares. */
  Script,
  /** Its variables and functions are its own. */
  StrictScript,
}

/** Names `arguments` as it names any other global. */
export function globalCodeIsScript(self: GlobalCode): boolean {
  return self !== GlobalCode.Function;
}

/**
 * `call` enters `function`, a copy of `factory` with all that is in it, where its callee is a closure of `factory`. `sequence`
 * is the copy and then the call. The text of the copy follows the text of the file. Set by the loader.
 */
export class CopiedFactory implements Value {
  constructor(
    readonly sequence: ExprId,
    readonly call: CallId,
    readonly function_: ExprId,
    /** Where the copy is in the text of the file. */
    readonly start: u32,
    readonly end: u32,
    /** Where `factory` is. */
    readonly writtenStart: u32,
  ) {}
}

export function fileInDefault(): FileInGrowable {
  return new FileInGrowable(
    /* exprs */ new Vec<Expr>(),
    /* stmts */ new Vec<Stmt>(),
    /* types */ new Vec<TypeNode>(),
    /* fns */ new Vec<Func>(),
    /* members */ new Vec<Member>(),
    FileKind.Ts,
    /* isJs */ false,
    /* isFlow */ false,
    /* checkDirective */ null,
    /* isForcedModule */ false,
    /* isScriptForProject */ false,
    /* isScriptWithCode */ false,
    /* runsBesideLoader */ false,
    /* unknownImportsOfTexts */ new Vec<ImportedName>(),
    /* importedRequires */ new Vec<ImportedRequire>(),
    /* placesOfImportedRequires */ new Vec<u32>(),
    /* importedConstants */ new Vec<ImportedConstant>(),
    /* textsOfDataFiles */ new Vec<TextOfDataFile>(),
    /* importedFileChangers */ new Vec<ImportedFileChanger>(),
    /* textsOfOtherFiles */ new Vec<TextOfOtherFile>(),
    /* exportsThatOthersTouch */ new Vec<u32>(),
    /* textsWrittenByLoader */ new Vec<TextWrittenByLoader>(),
    /* functionsWrittenByLoader */ new Vec<FunctionWrittenByLoader>(),
    /* replacedEvaluations */ new Vec<ReplacedEvaluation>(),
    /* knownEvaluations */ new Vec<KnownEvaluation>(),
    /* settledEvals */ new Vec<u32>(),
    /* copiedFactories */ new Vec<CopiedFactory>(),
    /* hasModuleSyntax */ false,
    /* hasErrors */ false,
    /* ranOutOfStack */ false,
    /* decorators */ new Vec<[DecoratorOwner, u32]>(),
    /* legacyDecorators */ false,
    /* mayBindAParameterTwice */ false,
    /* rareSyntax */ 0,
    /* diagnostics */ new Records<Diagnostic>(),
    /* hasParseDiagnostics */ false,
    /* syntaxErrors */ 0,
    /* errorPos */ 0,
    /* sourceLen */ 0,
    /* text */ cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault),
    /* body */ IdList.default_2(),
    /* references */ new Vec<[ReferenceKind, u32, u32, ResolutionMode]>(),
    /* commentDirectives */ new Vec<CommentDirective>(),
    /* ignoreComments */ new Vec<[u32, u32]>(),
    /* comments */ new Vec<Comment>(),
    /* mentioned */ new Vec<u64>(),
    /* withBodies */ new Vec<[u32, u32]>(),
    /* detachedSemicolons */ new Vec<[u32, u32]>(),
    /* bodyStarts */ new Vec<[u32, u32]>(),
    /* afterSkipped */ new Vec<u32>(),
    /* modifiersOfParams */ new Vec<Span<ModifierId>>(),
    /* modifiersOfStmts */ new Vec<[u32, Span<ModifierId>]>(),
    /* modifiersOfProps */ new Vec<[u32, Span<ModifierId>]>(),
    /* unclosedLiterals */ new Vec<[u32, u32]>(),
    /* strayDecorators */ new Vec<[u32, u32]>(),
    /* specifierUses */ new Vec<SpecifierUse>(),
    /* deferredImportCalls */ new Vec<[u32, u32]>(),
    /* importCallTypeArgs */ new Vec<[u32, IdList<TypeNodeId>]>(),
    /* importAttributes */ new Vec<[u32, u32]>(),
    /* specifierExpressions */ new Vec<u32>(),
    /* exportsFromExpressions */ new Vec<[u32, u32]>(),
    /* parens */ new Vec<[u32, u32, u32]>(),
    /* nonNullEnds */ new Vec<[u32, u32]>(),
    /* farNames */ new Vec<[u32, u32]>(),
    /* taggedTemplates */ new Vec<[u32, u32]>(),
    /* jsxExpressions */ new Vec<[u32, u32, u32]>(),
    JsxPragmas.default(),
    /* jsdocComments */ new Vec<[u32, u32]>(),
    /* jsdocAsterisks */ new Vec<u32>(),
    /* jsdocHosts */ new Vec<JsDocHost>(),
    /* jsdocTypes */ new Vec<[JsDocTypeOwner, u32]>(),
    /* jsdocModifiers */ new Vec<[u32, u32]>(),
    /* jsdocMemberComments */ refCellVecU32AndBoxU8sDefault().moved(),
    /* jsdocParamErrors */ new Vec<[u32, Pinned<Diagnostic>]>(),
    /* functionsWithParamTags */ new Vec<u32>(),
    /* unmatchedAugmentsTags */ new Vec<[u32, u32]>(),
    /* ids */ new Vec<u32>(),
    /* numbers */ new Vec<number>(),
    /* pats */ new Vec<Pat>(),
    /* patProps */ new Vec<PatProp>(),
    /* patElems */ new Vec<PatElem>(),
    /* params */ new Vec<Param>(),
    /* typeParams */ new Vec<TypeParam>(),
    /* classes */ new Records<Class>(),
    /* interfaces */ new Vec<Interface>(),
    /* aliases */ new Vec<Alias>(),
    /* enums */ new Vec<Enum>(),
    /* enumMembers */ new Vec<EnumMember>(),
    /* modules */ new Vec<Module>(),
    /* props */ new Vec<Prop>(),
    /* varDecls */ new Vec<VarDecl>(),
    /* calls */ new Vec<Call>(),
    /* cases */ new Vec<Case>(),
    new Vec<Jsx>(),
    /* imports */ new Vec<Import>(),
    /* importSpecs */ new Vec<ImportSpec>(),
    new Vec<ImportEquals>(),
    /* exports */ new Vec<Export>(),
    /* exportSpecs */ new Vec<ExportSpec>(),
    /* tupleElems */ new Vec<TupleElem>(),
    new Vec<Mapped>(),
    /* modifiers */ new Vec<Modifier>(),
    /* names */ new Vec<Name>(),
    /* bases */ new Array<u32>(20).fill(0),
    LazyCells.default().moved(),
    /* keywordIdentifierPositions */ new Vec<u32>(),
    new Buf(),
    /* templateParts */ new Vec<TemplatePart>(),
    /* templatePartStarts */ new Vec<[u32, u32]>(),
    /* jsxAttributeTexts */ new Vec<[u32, u32]>(),
    /* exportStarAttributes */ new Vec<[u32, u32]>(),
    /* bigintNames */ new Vec<[u32, u32]>(),
    /* isStrict */ false,
    /* isStrictBySyntax */ false,
  );
}

export function fileInAddAlias(self: FileInGrowable, node: Alias): AliasId {
  "use inline";
  const id = self.aliases.length;
  self.aliases.push(node);
  return id;
}

export function fileInAddCall(self: FileInGrowable, node: Call): CallId {
  "use inline";
  const id = self.calls.length;
  self.calls.push(node);
  return id;
}

export function fileInAddClass(self: FileInGrowable, node: Pinned<Class>): ClassId {
  "use inline";
  const id = self.classes.length;
  self.classes.push(node.copy());
  return id;
}

export function fileInAddEnum(self: FileInGrowable, node: Enum): EnumId {
  "use inline";
  const id = self.enums.length;
  self.enums.push(node);
  return id;
}

export function fileInAddExport(self: FileInGrowable, node: Export): ExportId {
  "use inline";
  const id = self.exports.length;
  self.exports.push(node);
  return id;
}

export function fileInAddFn(self: FileInGrowable, node: Func): FnId {
  "use inline";
  const id = self.fns.length;
  self.fns.push(node);
  return id;
}

export function fileInAddImport(self: FileInGrowable, node: Import): ImportId {
  "use inline";
  const id = self.imports.length;
  self.imports.push(node);
  return id;
}

export function fileInAddImportEquals(self: FileInGrowable, node: ImportEquals): ImportEqualsId {
  "use inline";
  const id = self.importEquals.length;
  self.importEquals.push(node);
  return id;
}

export function fileInAddInterface(self: FileInGrowable, node: Interface): InterfaceId {
  "use inline";
  const id = self.interfaces.length;
  self.interfaces.push(node);
  return id;
}

export function fileInAddJsx(self: FileInGrowable, node: Jsx): JsxId {
  "use inline";
  const id = self.jsx.length;
  self.jsx.push(node);
  return id;
}

export function fileInAddMapped(self: FileInGrowable, node: Mapped): MappedId {
  "use inline";
  const id = self.mapped.length;
  self.mapped.push(node);
  return id;
}

export function fileInAddModule(self: FileInGrowable, node: Module): ModuleId {
  "use inline";
  const id = self.modules.length;
  self.modules.push(node);
  return id;
}

export function fileInAddParam(self: FileInGrowable, node: Param): ParamId {
  "use inline";
  const id = self.params.length;
  self.params.push(node);
  return id;
}

function fileInAddPatNode(self: FileInGrowable, node: Pat): PatId {
  "use inline";
  const id = self.pats.length;
  self.pats.push(node);
  return id;
}

export function fileInAddStmtNode(self: FileInGrowable, node: Stmt): StmtId {
  "use inline";
  const id = self.stmts.length;
  self.stmts.push(node);
  return id;
}

function fileInAddTypeNode(self: FileInGrowable, node: TypeNode): TypeNodeId {
  "use inline";
  const id = self.types.length;
  self.types.push(node);
  return id;
}

export function fileInAddTypeParam(self: FileInGrowable, node: TypeParam): TypeParamId {
  "use inline";
  const id = self.typeParams.length;
  self.typeParams.push(node);
  return id;
}

export function fileInAddVarDecl(self: FileInGrowable, node: VarDecl): VarDeclId {
  "use inline";
  const id = self.varDecls.length;
  self.varDecls.push(node);
  return id;
}

/** Nodes that must be contiguous are collected first and appended together. */
export function fileInAddCases(self: FileInGrowable, nodes: Lasting<Case[]>): Span<CaseId> {
  "use inline";
  const start = self.cases.length;
  self.cases.add(nodes);
  return Span.new(start, nodes.length);
}

/** Nodes that must be contiguous are collected first and appended together. */
export function fileInAddImportSpecs(self: FileInGrowable, nodes: Lasting<ImportSpec[]>): Span<ImportSpecId> {
  "use inline";
  const start = self.importSpecs.length;
  self.importSpecs.add(nodes);
  return Span.new(start, nodes.length);
}

/** Nodes that must be contiguous are collected first and appended together. */
export function fileInAddMembers(self: FileInGrowable, nodes: Lasting<Member[]>): Span<MemberId> {
  "use inline";
  const start = self.members.length;
  self.members.add(nodes);
  return Span.new(start, nodes.length);
}

/** Nodes that must be contiguous are collected first and appended together. */
export function fileInAddModifiers(self: FileInGrowable, nodes: Lasting<Modifier[]>): Span<ModifierId> {
  "use inline";
  const start = self.modifiers.length;
  self.modifiers.add(nodes);
  return Span.new(start, nodes.length);
}

/** Nodes that must be contiguous are collected first and appended together. */
export function fileInAddParams(self: FileInGrowable, nodes: Lasting<Param[]>): Span<ParamId> {
  "use inline";
  const start = self.params.length;
  self.params.add(nodes);
  return Span.new(start, nodes.length);
}

/** Nodes that must be contiguous are collected first and appended together. */
export function fileInAddPatElems(self: FileInGrowable, nodes: Lasting<PatElem[]>): Span<PatElemId> {
  "use inline";
  const start = self.patElems.length;
  self.patElems.add(nodes);
  return Span.new(start, nodes.length);
}

/** Nodes that must be contiguous are collected first and appended together. */
export function fileInAddPatProps(self: FileInGrowable, nodes: Lasting<PatProp[]>): Span<PatPropId> {
  "use inline";
  const start = self.patProps.length;
  self.patProps.add(nodes);
  return Span.new(start, nodes.length);
}

/** Nodes that must be contiguous are collected first and appended together. */
export function fileInAddProps(self: FileInGrowable, nodes: Lasting<Prop[]>): Span<PropId> {
  "use inline";
  const start = self.props.length;
  self.props.add(nodes);
  return Span.new(start, nodes.length);
}

/** Nodes that must be contiguous are collected first and appended together. */
export function fileInAddTypeParams(self: FileInGrowable, nodes: Lasting<TypeParam[]>): Span<TypeParamId> {
  "use inline";
  const start = self.typeParams.length;
  self.typeParams.add(nodes);
  return Span.new(start, nodes.length);
}

/** Nodes that must be contiguous are collected first and appended together. */
export function fileInAddVarDecls(self: FileInGrowable, nodes: Lasting<VarDecl[]>): Span<VarDeclId> {
  "use inline";
  const start = self.varDecls.length;
  self.varDecls.add(nodes);
  return Span.new(start, nodes.length);
}

/**
 * Returns the bit of `FileIn::mentioned` that represents `text`. It depends only on the text, so it's a constant for a
 * text that's known at compile time.
 */
export function mentionBit(text: Bytes): u32 {
  let words: [u64, u64] = [0n, 0n];
  let at: usize = 0;
  while (at < text.length && at < 16) {
    const at3 = Math.trunc(at / 8);
    words = with2(words, at3, at2(words, at3) | wrapU64(u64(text[at]) << u64((at % 8) * 8)));
    at++;
  }
  return mentionBitOf(words, text.length);
}

/**
 * The bit of `FileIn::mentioned` that's also set if the file mentions `use`, or a text that starts with `use` and an
 * ASCII capital or digit, which is what React treats as a hook name.
 */
export const HOOK_MENTION_BIT: u32 = BYTES_USE_0_FOLDED;

/** `mentionBit` of the text of length `len` whose first 16 bytes are `words`, little endian and padded with zeros. */
export function mentionBitOf(words: [u64, u64], len: usize): u32 {
  "use inline";
  const rest = len < 16 ? 0n : u64(len);
  const mixed: u64 = words[0] ^ rotateLeftU64(words[1], 29) ^ rotateLeftU64(rest, 17);
  return int((wrapU64(mixed * 0x9e3779b97f4a7c15n) >> u64((64 - ctz64(u64(MENTIONED_BITS))) >>> 0)) & 0xffffffffn);
}

/** `node.Modifiers()` of the parameter `p`: keywords and decorators, in source order. */
export function fileInParamModifiers_Growable(self: FileInGrowable, p: ParamId): Span<ModifierId> {
  "use inline";
  return p < self.modifiersOfParams.length ? self.modifiersOfParams.room[p] : EMPTY_SPAN;
}

/** `node.Modifiers()` of the parameter `p`: keywords and decorators, in source order. */
export function fileInParamModifiers(self: Pinned<FileInInArena>, p: ParamId): Span<ModifierId> {
  return p < self.modifiersOfParams.length ? self.modifiersOfParams[p] : EMPTY_SPAN;
}

/** Returns `node.Modifiers()` of the statement `s`. */
export function fileInStmtModifiers_Growable(self: FileInGrowable, s: StmtId): Span<ModifierId> {
  "use inline";
  if (s < self.stmts.length) {
    const statement = self.stmts.room[s];
    if (stmtKindMayHaveModifiers(statement.kind)) return fileInFindStmtModifiers(self, s);
  }
  return EMPTY_SPAN;
}

/** Returns `node.Modifiers()` of the statement `s`. */
export function fileInStmtModifiers(self: Pinned<FileInInArena>, s: StmtId): Span<ModifierId> {
  "use inline";
  if (s < self.stmts.length) {
    const statement = self.stmts[s];
    if (stmtKindMayHaveModifiers(statement.kind)) return fileInFindStmtModifiers_InArena(self, s);
  }
  return EMPTY_SPAN;
}

function fileInFindStmtModifiers(self: FileInGrowable, s: StmtId): Span<ModifierId> {
  return stmtModifiersIn(self.modifiersOfStmts.all(), s);
}

function fileInFindStmtModifiers_InArena(self: Pinned<FileInInArena>, s: StmtId): Span<ModifierId> {
  return stmtModifiersIn(self.modifiersOfStmts, s);
}

/** `node.Modifiers()` of the member `p` of an object literal. */
export function fileInPropModifiers(self: Pinned<FileInInArena>, p: PropId): Span<ModifierId> {
  const list = self.modifiersOfProps;
  const all: Lasting<[u32, Span<ModifierId>][]> = list !== null ? list.all() : [];
  const found = searchBy(all, x => {
    return orderOf(x[0], p);
  });
  const span = !(found instanceof ThrownUsize) ? (self.modifiersOfProps !== null ? self.modifiersOfProps.all() : [])[found][1] : EMPTY_SPAN;
  return span;
}

/** The texts of the template whose substitutions are `exprs`. */
export function fileInTemplateTexts<U>(self: U, exprs: IdList<ExprId>): IdList<SemaAtom> {
  "use inline";
  return IdList.new((exprs.start + exprs.len) >>> 0, (exprs.len + 1) >>> 0);
}

/** The type arguments of the import call whose arguments are `args`. */
export function fileInTypeArgsOfImportCall_Growable(self: FileInGrowable, args: IdList<ExprId>): IdList<TypeNodeId> {
  const specifier = fileInIdAt2(self, args, 0);
  const result = self.importCallTypeArgs.all().find(item => item[0] === specifier) ?? null;
  return result !== null ? result[1] : EMPTY_ID_LIST;
}

/** The type arguments of the import call whose arguments are `args`. */
export function fileInTypeArgsOfImportCall(self: Pinned<FileInInArena>, args: IdList<ExprId>): IdList<TypeNodeId> {
  const specifier = fileInIdAt(self, args, 0);
  const list = self.importCallTypeArgs;
  const all: Lasting<[u32, IdList<TypeNodeId>][]> = list !== null ? list.all() : [];
  const result: [u32, IdList<TypeNodeId>] | null = all.find(item => item[0] === specifier) ?? null;
  return result !== null ? result[1] : EMPTY_ID_LIST;
}

/**
 * `Attributes` of the `ImportTypeNode` `node`, an `ExprKind.Object`. They're the first attributes after its
 * argument.
 */
export function fileInAttributesOfImportType(self: Pinned<FileInInArena>, node: TypeNodeId): ExprId | null {
  const kind = self.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Import) return null;
  const { spec, args } = kind;
  // An argument that isn't a string is in `args`.
  if (kind.attributes === ImportAttributesToken.None) return null;
  const range = args.range();
  const ids = self.ids;
  const [rangeFrom, to] = range;
  let argumentEnd: u32;
  done: {
    if (rangeFrom < to) {
      const argument = scopeIdFrom(ids[rangeFrom]);
      if (atomIsNone(spec)) {
        argumentEnd = self.types[argument].end;
        break done;
      }
    }
    argumentEnd = self.types[node].pos;
  }
  const list = self.importAttributes;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  let found: [u32, u32] | null = null;
  for (const item of all) {
    if (item[0] > argumentEnd) {
      found = item;
      break;
    }
  }
  return found !== null ? found[1] : null;
}

/** Sets the kind of `stmt` to `kind`, and records `stmt` in the declaration it holds. */
export function fileInSetStmtKind(self: FileInGrowable, stmt: StmtId, kind: StmtKind): void {
  self.stmts.room[stmt] = self.stmts.room[stmt].withKind(kind);
  switch (kind.kind) {
    case StmtKindTag.Interface: {
      const interface_ = kind.value;
      self.interfaces.room[interface_] = self.interfaces.room[interface_].withStmt(stmt);
      return;
    }
    case StmtKindTag.TypeAlias: {
      const alias = kind.value;
      self.aliases.room[alias] = self.aliases.room[alias].withStmt(stmt);
      return;
    }
    case StmtKindTag.Enum: {
      const enumeration = kind.value;
      self.enums.room[enumeration] = self.enums.room[enumeration].withStmt(stmt);
      return;
    }
    case StmtKindTag.Module: {
      const module = kind.value;
      self.modules.room[module] = self.modules.room[module].withStmt(stmt);
      return;
    }
    case StmtKindTag.ImportEquals: {
      const import_ = kind.value;
      self.importEquals.room[import_] = self.importEquals.room[import_].withStmt(stmt);
      return;
    }
    case StmtKindTag.Import: {
      const import_ = kind.value;
      self.imports.room[import_] = self.imports.room[import_].withStmt(stmt);
      return;
    }
    case StmtKindTag.ExportNamed: {
      const export_ = kind.value;
      self.exports.room[export_] = self.exports.room[export_].withStmt(stmt);
      return;
    }
    default:
      return;
  }
}

export function fileInModifierList_Growable(self: FileInGrowable, list: Span<ModifierId>): Lasting<Modifier[]> {
  "use inline";
  const range = list.range();
  return subarray(self.modifiers.room, range[0], range[1]);
}

export function fileInModifierList(self: Pinned<FileInInArena>, list: Span<ModifierId>): Lasting<Modifier[]> {
  "use inline";
  const range = list.range();
  return subarray(self.modifiers, range[0], range[1]);
}

/** `ModifiersToFlags` */
export function fileInModifiersToFlags_Growable(self: FileInGrowable, list: Span<ModifierId>): Flags {
  "use inline";
  let flags: Flags = 0;
  for (const modifier of fileInModifierList_Growable(self, list)) flags = (flags | modifierKindFlag(modifier.kind)) >>> 0;
  return flags;
}

/** `ModifiersToFlags` */
export function fileInModifiersToFlags(self: Pinned<FileInInArena>, list: Span<ModifierId>): Flags {
  "use inline";
  let flags: Flags = 0;
  for (const modifier of fileInModifierList(self, list)) flags = (flags | modifierKindFlag(modifier.kind)) >>> 0;
  return flags;
}

/** Returns the position of the first `flag` in `list`. */
export function fileInFindModifier(self: Pinned<FileInInArena>, list: Span<ModifierId>, flag: Flags): u32 | null {
  const result =
    fileInModifierList(self, list).find(item => equalsModifierKind(item.kind, { kind: ModifierKindTag.Keyword, value: flag })) ?? null;
  return result !== null ? result.pos : null;
}

/** True if the file has a `Parse` or a `Grammar` diagnostic. */
export function fileInHasParseOrGrammarDiagnostics(self: Pinned<FileInInArena>): boolean {
  return cowDeref<Diagnostic, Records<Diagnostic>>(self.diagnostics).some(x => {
    const kind = x.kind;
    return kind === DiagnosticKind.Parse || kind === DiagnosticKind.Grammar;
  });
}

/**
 * True if `GetSyntacticDiagnostics` can return the diagnostics that only JavaScript files get: a `Js` diagnostic,
 * or one from `getAdditionalJSSyntacticDiagnostics`, which are about decorators.
 */
export function fileInMayHaveJavascriptDiagnostics(self: Pinned<FileInInArena>): boolean {
  const all = cowDeref<Diagnostic, Records<Diagnostic>>(self.diagnostics);
  return self.isJs && ((self.decorators !== null ? self.decorators.all() : []).length !== 0 || all.some(x => x.kind === DiagnosticKind.Js));
}

/** True if a diagnostic with `code` starts at `start`. */
export function fileInHasDiagnostic(self: Pinned<FileInInArena>, start: u32, code: u32): boolean {
  return cowDeref<Diagnostic, Records<Diagnostic>>(self.diagnostics).some(x => x.start === start && x.code === code);
}

/** `GetThisParameter`: returns the first of `params` if it's named `this`, and the rest. */
export function fileInSplitThisParameter(self: FileInGrowable, params: Span<ParamId>): [ParamId, Span<ParamId>] {
  const fromStart = params.start;
  const end = (params.start + params.len) >>> 0;
  if (fromStart < end) {
    const first = scopeIdFrom(fromStart);
    const kind = self.pats.room[self.params.room[first].pat].kind;
    if (kind.kind === PatKindTag.Ident && kind.value === KNOWN_this)
      return [first, Span.new((params.start + 1) >>> 0, (params.len - 1) >>> 0)];
  }
  return [PARAM_ID_NONE, params];
}

/** `GetThisParameter`: returns the first of `params` if it's named `this`, and the rest. */
export function fileInSplitThisParameter_InArena(self: Pinned<FileInInArena>, params: Span<ParamId>): [ParamId, Span<ParamId>] {
  const fromStart = params.start;
  const end = (params.start + params.len) >>> 0;
  if (fromStart < end) {
    const first = scopeIdFrom(fromStart);
    const kind = self.pats[self.params[first].pat].kind;
    if (kind.kind === PatKindTag.Ident && kind.value === KNOWN_this)
      return [first, Span.new((params.start + 1) >>> 0, (params.len - 1) >>> 0)];
  }
  return [PARAM_ID_NONE, params];
}

/** `NodeFlagsInWithStatement` for the node at `pos`. */
export function fileInIsInWith(self: Pinned<FileInInArena>, pos: u32): boolean {
  "use inline";
  const list = self.withBodies;
  return (list !== null ? list.all() : []).length !== 0 && fileInIsInWithBody(self, pos);
}

function fileInIsInWithBody(self: Pinned<FileInInArena>, pos: u32): boolean {
  "use inline";
  const list = self.withBodies;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  return all.some(x => pos >= x[0] && pos < x[1]);
}

/** Where the text that was read ends. The texts of `knownEvaluations` and of `copiedFactories` follow it. */
export function fileInWrittenTextEnd(self: Pinned<FileInInArena>): u32 {
  const list = self.knownEvaluations;
  if ((list !== null ? list.all() : []).length === 0 && (self.copiedFactories !== null ? self.copiedFactories.all() : []).length === 0)
    return cowDeref_U8s(self.text).length >>> 0;
  return self.sourceLen;
}

/** The build replaces no names there: the program evaluates the text as it is. */
export function fileInIsInKnownEvaluation(self: Pinned<FileInInArena>, pos: u32): boolean {
  "use inline";
  const list = self.knownEvaluations;
  return (list !== null ? list.all() : []).length !== 0 && pos > self.sourceLen && !fileInIsInCopiedFactory(self, pos);
}

export function fileInIsInCopiedFactory(self: Pinned<FileInInArena>, pos: u32): boolean {
  "use inline";
  const list = self.copiedFactories;
  const all: Lasting<CopiedFactory[]> = list !== null ? list.all() : [];
  return all.length > 0 && pos >= all[0].start;
}

/** The program enters copies of the factory that is written there. */
export function fileInIsInFactoryWithCopies(self: Pinned<FileInInArena>, pos: u32): boolean {
  "use inline";
  const list = self.copiedFactories;
  const all: Lasting<CopiedFactory[]> = list !== null ? list.all() : [];
  return all.some(x => pos >= x.writtenStart && pos < (x.writtenStart + ((x.end - x.start) >>> 0)) >>> 0);
}

function fileInCopiedFactoryAt(self: Pinned<FileInInArena>, pos: u32): CopiedFactory | null {
  const list = self.copiedFactories;
  const all: Lasting<CopiedFactory[]> = list !== null ? list.all() : [];
  const to = partitionPoint(all, 0, all.length, it => it.start <= pos);
  return to > 0 ? all[to - 1] : null;
}

export function fileInCopiedFactoryOf(self: Pinned<FileInInArena>, sequence: ExprId): CopiedFactory | null {
  const list = self.copiedFactories;
  const all: Lasting<CopiedFactory[]> = list !== null ? list.all() : [];
  if (all.length === 0) return null;
  const found = searchBy(all, x => u32Cmp(x.sequence, sequence));
  const result = found instanceof ThrownUsize ? null : found;
  return result !== null ? all[result] : null;
}

/** Whether the loader wrote the import() or the function at `pos` in place of a call that evaluates a string. */
function fileInReplacesEvaluation(self: Pinned<FileInInArena>, pos: u32): boolean {
  const list = self.textsWrittenByLoader;
  if ((list !== null ? list.all() : []).length === 0) return false;
  const all = cowDeref_U8s(self.text);
  return !(pos <= all.length && startsWithText(cut(all, pos), "import"));
}

/** Whether the loader wrote `function` in place of a call of `Function`. */
export function fileInIsEvaluatedFunction(self: Pinned<FileInInArena>, function_: FnId): boolean {
  "use inline";
  const list = self.functionsWrittenByLoader;
  const all: Lasting<FunctionWrittenByLoader[]> = list !== null ? list.all() : [];
  return all.some(x => x.function_ === function_) && fileInReplacesEvaluation(self, self.fns[function_].start);
}

export function fileInReplacedEvaluation(self: Pinned<FileInInArena>, expression: ExprId): ReplacedEvaluation | null {
  const list = self.replacedEvaluations;
  const all: Lasting<ReplacedEvaluation[]> = list !== null ? list.all() : [];
  return all.find(item => item.expression === expression) ?? null;
}

/** Where the call is that evaluates what is at `pos`, or enters the copy there. `pos` itself in the text that was read. */
export function fileInPositionOfEvaluation(self: Pinned<FileInInArena>, pos: u32): u32 {
  const copied = fileInCopiedFactoryAt(self, pos);
  if (copied !== null) return self.exprs[self.calls[copied.call].callee].pos;
  const list = self.knownEvaluations;
  const all: Lasting<KnownEvaluation[]> = list !== null ? list.all() : [];
  const count = partitionPoint(all, 0, all.length, it => it.start <= pos);
  if (count === 0) return pos;
  return self.exprs[self.calls[all[count - 1].call].callee].pos;
}

/** The functions of `knownEvaluations` that see the global scope alone, sorted. */
export function fileInGlobalCode(self: Pinned<FileInInArena>): Vec<[FnId, GlobalCode]> {
  const list = self.knownEvaluations;
  const all: Lasting<KnownEvaluation[]> = list !== null ? list.all() : [];
  const found = pinned(new Vec<[u32, GlobalCode]>());
  for (const item of all) {
    if (!item.isInGlobalScope) continue;
    const f = (it: KnownEvaluation): [FnId, GlobalCode] | null => {
      const root = fileInSkipTypeAssertions(self, it.function_);
      const kind = self.exprs[root].kind;
      if (kind.kind !== ExprKindTag.Fn) return null;
      const function_ = kind.value;
      const isStrict = self.fns[function_].isStrict;
      const code = !(it.isScript as boolean)
        ? GlobalCode.Function
        : (it.isScript as boolean) && !isStrict
          ? GlobalCode.Script
          : GlobalCode.StrictScript;
      return [function_, code];
    };
    const fnId = f(item);
    if (fnId === null) continue;
    found.push(fnId);
  }
  sortPart(found.room, 0, found.length, (x, y) => {
    return orderOf(x[0], y[0]);
  });
  return found.moved();
}

export function fileInKnownEvaluationsOf(self: Pinned<FileInInArena>, call: CallId): Lasting<KnownEvaluation[]> {
  const list = self.knownEvaluations;
  const all: Lasting<KnownEvaluation[]> = list !== null ? list.all() : [];
  const first = partitionPoint(all, 0, all.length, it => u32Cmp(it.call, call) < 0);
  const count = partitionPoint(all, first, all.length, it => it.call === call);
  return subarray(all, first, first + count);
}

export function fileInIsSettledEval(self: Pinned<FileInInArena>, call: CallId): boolean {
  "use inline";
  const list = self.settledEvals;
  if ((list !== null ? list.all() : []).length === 0) return false;
  const settledEvals = self.settledEvals;
  const all: Lasting<u32[]> = settledEvals !== null ? settledEvals.all() : [];
  return !(searchBy(all, x => u32Cmp(x, call)) instanceof ThrownUsize);
}

/** The arguments of `call` that the program writes. */
export function fileInWrittenArgs(self: Pinned<FileInInArena>, call: CallId): IdList<ExprId> {
  "use inline";
  const args = self.calls[call].args;
  const known = fileInKnownEvaluationsOf(self, call).length;
  return IdList.new(args.start, (args.len - known) >>> 0);
}

/**
 * `NodeFlagsJSDoc`, `NodeFlagsReparsed` for the node at `pos`: true if it's in a JSDoc comment of a JavaScript
 * file.
 */
export function fileInIsInJsdoc_Growable(self: FileInGrowable, pos: u32): boolean {
  "use inline";
  return self.jsdocComments.length !== 0 && fileInIsInJsdocComment(self, pos);
}

/**
 * `NodeFlagsJSDoc`, `NodeFlagsReparsed` for the node at `pos`: true if it's in a JSDoc comment of a JavaScript
 * file.
 */
export function fileInIsInJsdoc(self: Pinned<FileInInArena>, pos: u32): boolean {
  "use inline";
  const list = self.jsdocComments;
  return (list !== null ? list.all() : []).length !== 0 && fileInIsInJsdocComment_InArena(self, pos);
}

function fileInIsInJsdocComment(self: FileInGrowable, pos: u32): boolean {
  "use inline";
  const after = partitionPoint(self.jsdocComments.room, 0, self.jsdocComments.length, c => c[0] <= pos);
  return after > 0 && pos < self.jsdocComments.room[after - 1][1];
}

function fileInIsInJsdocComment_InArena(self: Pinned<FileInInArena>, pos: u32): boolean {
  const list = self.jsdocComments;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  const after = partitionPoint(all, 0, all.length, c => c[0] <= pos);
  return after > 0 && pos < (self.jsdocComments !== null ? self.jsdocComments.all() : [])[after - 1][1];
}

/** `NodeFlagsHasJSDoc` for a node whose first token is at `token`. See `jsdocHosts`. */
export function fileInJsdocHostAt(self: Pinned<FileInInArena>, token: u32): JsDocHost | null {
  const list = self.jsdocHosts;
  const all: Lasting<JsDocHost[]> = list !== null ? list.all() : [];
  const index = searchBy(all, x => orderOf(x.token, token));
  const result = index instanceof ThrownUsize ? null : index;
  const jsDocHost = result !== null ? (self.jsdocHosts !== null ? self.jsdocHosts.all() : [])[result] : null;
  return jsDocHost;
}

/** Returns the type that a `@type` tag assigns to `owner`, or `NONE` if there is none. */
export function fileInJsdocType(self: Pinned<FileInInArena>, owner: JsDocTypeOwner): TypeNodeId {
  "use inline";
  const list = self.jsdocTypes;
  if ((list !== null ? list.all() : []).length === 0) return TYPE_NODE_ID_NONE;
  return fileInFindJsdocType(self, owner);
}

function fileInFindJsdocType(self: Pinned<FileInInArena>, owner: JsDocTypeOwner): TypeNodeId {
  const list = self.jsdocTypes;
  const all: Lasting<[JsDocTypeOwner, u32][]> = list !== null ? list.all() : [];
  const index = searchBy(all, x => jsDocTypeOwnerCmp(x[0], owner));
  if (!(index instanceof ThrownUsize)) {
    const list = self.jsdocTypes;
    return (list !== null ? list.all() : [])[index][1];
  }
  return TYPE_NODE_ID_NONE;
}

/** Returns the member `m`'s entry in `jsdocMemberComments`, or an empty text if there is none. */
export function fileInJsdocCommentOfMember(self: Pinned<FileInInArena>, m: MemberId): Bytes {
  const index = searchBy(cowDeref<[MemberId, Bytes]>(self.jsdocMemberComments), x => u32Cmp(x[0], m));
  if (!(index instanceof ThrownUsize)) return cowDeref<[MemberId, Bytes]>(self.jsdocMemberComments)[index][1];
  return NOTHING;
}

/** Returns the modifiers that JSDoc tags add to the assignment `e`. */
export function fileInJsdocModifiersOf(self: Pinned<FileInInArena>, e: ExprId): Flags {
  const list = self.jsdocModifiers;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  const index = searchBy(all, x => u32Cmp(x[0], e));
  if (!(index instanceof ThrownUsize)) {
    const list = self.jsdocModifiers;
    return (list !== null ? list.all() : [])[index][1];
  }
  return 0;
}

export function fileInBranches_Growable(self: FileInGrowable, at: BranchesAt): Branches {
  return branchesAtOf(at, self.ids.all());
}

export function fileInBranches(self: Pinned<FileInInArena>, at: BranchesAt): Branches {
  return branchesAtOf(at, self.ids);
}

export function fileInListAt_GrowableTypeNodeId(self: FileInGrowable, list: u32): IdList<TypeNodeId> {
  return listAtOf(list, self.ids.all());
}

export function fileInListAt(self: Pinned<FileInInArena>, list: u32): IdList<TypeNodeId> {
  return listAtOf(list, self.ids);
}

/** Returns `TaggedTemplateExpression.Template`, or `NONE` if `call` isn't a tagged template. */
export function fileInTemplateOf_Growable(self: FileInGrowable, call: CallId): ExprId {
  return templateIn(self.taggedTemplates.all(), call);
}

/** Returns `TaggedTemplateExpression.Template`, or `NONE` if `call` isn't a tagged template. */
export function fileInTemplateOf(self: Pinned<FileInInArena>, call: CallId): ExprId {
  const list = self.taggedTemplates;
  return templateIn(list !== null ? list.all() : [], call);
}

/** Returns the position of the name in the `Dot` expression `e`. */
export function fileInNamePos_Growable(self: FileInGrowable, e: ExprId): u32 {
  "use inline";
  return namePosIn(self.exprs.all(), self.farNames.all(), e);
}

/** Returns the position of the name in the `Dot` expression `e`. */
export function fileInNamePos(self: Pinned<FileInInArena>, e: ExprId): u32 {
  "use inline";
  const list = self.farNames;
  return namePosIn(self.exprs, list !== null ? list.all() : [], e);
}

export function fileInIdAt2(self: FileInGrowable, list: IdList<u32>, i: usize): u32 {
  return scopeIdFrom(self.ids.room[list.start + i]);
}

export function fileInIdAt(self: Pinned<FileInInArena>, list: IdList<u32>, i: usize): u32 {
  return scopeIdFrom(self.ids[list.start + i]);
}

export function fileInSetParamModifiers(self: FileInGrowable, p: ParamId, list: Span<ModifierId>): void {
  "use inline";
  if (list.isEmpty()) return;
  if (self.modifiersOfParams.length <= p) self.modifiersOfParams.resize(p + 1, EMPTY_SPAN);
  self.modifiersOfParams.room[p] = list;
}

export function fileInExpr(self: FileInGrowable, kind: ExprKind, pos: u32, end: u32): ExprId {
  const id = self.exprs.length;
  self.exprs.push(new Expr(kind, pos, end));
  self.exprFlags.push(kindFlags(kind));
  return id;
}

export function fileInStmt(self: FileInGrowable, kind: StmtKind, pos: u32): StmtId {
  const stmt = fileInAddStmtNode(self, new Stmt({ kind: StmtKindTag.Empty }, pos, TextRange.default()));
  fileInSetStmtKind(self, stmt, kind);
  return stmt;
}

export function fileInTy(self: FileInGrowable, kind: TypeNodeKind, pos: u32, end: u32): TypeNodeId {
  "use inline";
  return fileInAddTypeNode(self, new TypeNode(kind, pos, end));
}

export function fileInPat(self: FileInGrowable, kind: PatKind, pos: u32, end: u32): PatId {
  "use inline";
  return fileInAddPatNode(self, new Pat(kind, pos, end));
}

export function fileInNumber(self: FileInGrowable, value: number): u32 {
  "use inline";
  self.numbers.push(value);
  return (self.numbers.length - 1) >>> 0;
}

export function fileInList<T_ extends number>(self: FileInGrowable, items: Lasting<T_[]>): IdList<T_> {
  "use inline";
  const start = self.ids.length;
  for (const item of items) self.ids.push(item);
  return IdList.new(start, items.length);
}

export function fileInStoreBranches(self: FileInGrowable, branches: Branches): BranchesAt {
  "use inline";
  const at = self.ids.length;
  self.ids.push(branches.yes);
  self.ids.push(branches.no);
  return at;
}

export function fileInStoreList(self: FileInGrowable, list: IdList<TypeNodeId>): u32 {
  "use inline";
  if (list.isEmpty()) return 0xffffffff;
  const at = self.ids.length;
  self.ids.pushAll(list.start, list.len);
  return at;
}

/** Builds the kind for `obj.name`. The caller must add it as the very next expression, ending at `end`. */
export function fileInDot(self: FileInGrowable, given: [ExprId, Chain], given2: [SemaAtom, u32], end: u32): ExprKind {
  const [obj, chain] = given;
  const [name, namePos] = given2;
  const beforeEnd: u32 | null = end >= namePos ? end - namePos : null;
  const near: u16 | null = beforeEnd !== null ? (beforeEnd <= 0xffff ? beforeEnd : null) : null;
  let nameBeforeEnd: u16;
  if (near !== null && near < FAR_IN_BRACKETS) {
    nameBeforeEnd = near;
  } else {
    const next = self.exprs.length;
    self.farNames.push([next, namePos]);
    nameBeforeEnd = FAR;
  }
  return { kind: ExprKindTag.Dot, obj, name, chain, nameBeforeEnd };
}

/** `dot` for `obj["name"]`, whose literal starts at `namePos`. */
export function fileInDotInBrackets(self: FileInGrowable, given: [ExprId, Chain], given2: [SemaAtom, u32]): ExprKind {
  const [obj, chain] = given;
  const [name, namePos] = given2;
  const next = self.exprs.length;
  self.farNames.push([next, namePos]);
  return { kind: ExprKindTag.Dot, obj, name, chain, nameBeforeEnd: FAR_IN_BRACKETS };
}

/** Adds a diagnostic without arguments for the range `start..end`. */
export function fileInError(self: FileInGrowable, kind: DiagnosticKind, start: u32, end: u32, code: u32): void {
  "use inline";
  const diagnostic = pinned(Diagnostic.new(kind, [start, end], code, []));
  self.diagnostics.push(diagnostic);
}

/** For lists that stay with the parser */
export function fileInExpect(self: FileInGrowable, textLength: usize): void {
  const bytes = Math.max(textLength, 0xc000);
  self.exprs.growsTo(bytes >> 2);
  self.ids.growsTo(bytes >> 2);
  self.types.growsTo(bytes >> 3);
  self.stmts.growsTo(bytes >> 4);
  self.props.growsTo(bytes >> 4);
  self.calls.growsTo(bytes >> 4);
  self.pats.growsTo(bytes >> 4);
  self.names.growsTo(bytes >> 4);
  self.numbers.growsTo(bytes >> 3);
  self.modifiers.growsTo(bytes >> 3);
  self.members.growsTo(bytes >> 5);
  self.params.growsTo(bytes >> 5);
  self.varDecls.growsTo(bytes >> 5);
  self.patProps.growsTo(bytes >> 5);
  self.parens.growsTo(bytes >> 4);
  self.fns.growsTo(bytes >> 6);
  self.comments.growsTo(bytes >> 6);
}

export function fileInClear(self: FileInGrowable): void {
  const {
    exprs,
    stmts,
    types,
    fns,
    members,
    unknownImportsOfTexts,
    importedRequires,
    placesOfImportedRequires,
    importedConstants,
    textsOfDataFiles,
    importedFileChangers,
    textsOfOtherFiles,
    exportsThatOthersTouch,
    textsWrittenByLoader,
    functionsWrittenByLoader,
    replacedEvaluations,
    knownEvaluations,
    settledEvals,
    copiedFactories,
    decorators,
    diagnostics,
    references,
    commentDirectives,
    ignoreComments,
    comments,
    mentioned,
    withBodies,
    detachedSemicolons,
    bodyStarts,
    afterSkipped,
    modifiersOfParams,
    modifiersOfStmts,
    modifiersOfProps,
    unclosedLiterals,
    strayDecorators,
    specifierUses,
    deferredImportCalls,
    importCallTypeArgs,
    importAttributes,
    specifierExpressions,
    exportsFromExpressions,
    parens,
    nonNullEnds,
    farNames,
    taggedTemplates,
    jsxExpressions,
    jsxPragmas,
    jsdocComments,
    jsdocAsterisks,
    jsdocHosts,
    jsdocTypes,
    jsdocModifiers,
    jsdocMemberComments,
    jsdocParamErrors,
    functionsWithParamTags,
    unmatchedAugmentsTags,
    ids,
    numbers,
    pats,
    patProps,
    patElems,
    params,
    typeParams,
    classes,
    interfaces,
    aliases,
    enums,
    enumMembers,
    modules,
    props,
    varDecls,
    calls,
    cases,
    jsx,
    imports,
    importSpecs,
    importEquals,
    exports,
    exportSpecs,
    tupleElems,
    mapped,
    modifiers,
    names,
  } = self;
  const bases = self.bases;
  const {
    lazy,
    keywordIdentifierPositions,
    exprFlags,
    templateParts,
    templatePartStarts,
    jsxAttributeTexts,
    exportStarAttributes,
    bigintNames,
  } = self;
  exprs.length = 0;
  stmts.length = 0;
  types.length = 0;
  fns.length = 0;
  members.length = 0;
  self.kind = FileKind.Ts;
  self.isJs = false;
  self.isFlow = false;
  self.checkDirective = null;
  self.isForcedModule = false;
  self.isScriptForProject = false;
  self.isScriptWithCode = false;
  self.runsBesideLoader = false;
  unknownImportsOfTexts.length = 0;
  importedRequires.length = 0;
  placesOfImportedRequires.length = 0;
  importedConstants.length = 0;
  textsOfDataFiles.length = 0;
  importedFileChangers.length = 0;
  textsOfOtherFiles.length = 0;
  exportsThatOthersTouch.length = 0;
  textsWrittenByLoader.length = 0;
  functionsWrittenByLoader.length = 0;
  replacedEvaluations.length = 0;
  knownEvaluations.length = 0;
  settledEvals.length = 0;
  copiedFactories.length = 0;
  self.hasModuleSyntax = false;
  self.hasErrors = false;
  self.ranOutOfStack = false;
  decorators.length = 0;
  self.legacyDecorators = false;
  self.mayBindAParameterTwice = false;
  self.rareSyntax = 0;
  diagnostics.length = 0;
  self.hasParseDiagnostics = false;
  self.syntaxErrors = 0;
  self.errorPos = 0;
  self.sourceLen = 0;
  self.text = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
  self.body = IdList.default_2();
  references.length = 0;
  commentDirectives.length = 0;
  ignoreComments.length = 0;
  comments.length = 0;
  mentioned.length = 0;
  withBodies.length = 0;
  detachedSemicolons.length = 0;
  bodyStarts.length = 0;
  afterSkipped.length = 0;
  modifiersOfParams.length = 0;
  modifiersOfStmts.length = 0;
  modifiersOfProps.length = 0;
  unclosedLiterals.length = 0;
  strayDecorators.length = 0;
  specifierUses.length = 0;
  deferredImportCalls.length = 0;
  importCallTypeArgs.length = 0;
  importAttributes.length = 0;
  specifierExpressions.length = 0;
  exportsFromExpressions.length = 0;
  parens.length = 0;
  nonNullEnds.length = 0;
  farNames.length = 0;
  taggedTemplates.length = 0;
  jsxExpressions.length = 0;
  jsxPragmas.become(JsxPragmas.default());
  jsdocComments.length = 0;
  jsdocAsterisks.length = 0;
  jsdocHosts.length = 0;
  jsdocTypes.length = 0;
  jsdocModifiers.length = 0;
  jsdocMemberComments.length = 0;
  jsdocParamErrors.length = 0;
  functionsWithParamTags.length = 0;
  unmatchedAugmentsTags.length = 0;
  ids.length = 0;
  numbers.length = 0;
  pats.length = 0;
  patProps.length = 0;
  patElems.length = 0;
  params.length = 0;
  typeParams.length = 0;
  classes.length = 0;
  interfaces.length = 0;
  aliases.length = 0;
  enums.length = 0;
  enumMembers.length = 0;
  modules.length = 0;
  props.length = 0;
  varDecls.length = 0;
  calls.length = 0;
  cases.length = 0;
  jsx.length = 0;
  imports.length = 0;
  importSpecs.length = 0;
  importEquals.length = 0;
  exports.length = 0;
  exportSpecs.length = 0;
  tupleElems.length = 0;
  mapped.length = 0;
  modifiers.length = 0;
  names.length = 0;
  copyOver(bases, 0, filled(20, 0));
  lazy.become(LazyCells.default2());
  keywordIdentifierPositions.length = 0;
  exprFlags.length = 0;
  templateParts.length = 0;
  templatePartStarts.length = 0;
  jsxAttributeTexts.length = 0;
  exportStarAttributes.length = 0;
  bigintNames.length = 0;
  self.isStrict = false;
  self.isStrictBySyntax = false;
}

/**
 * Returns the file with every list at its final size in `arena`, which belongs to `session`. Also returns the long
 * lists, emptied, so the next file the thread parses reuses their capacity.
 */
export function fileInIntoArena(self: FileInGrowable, session: Pinned<Session>): [Pinned<FileInInArena>, FileInGrowable] {
  "use inline";
  const file = fileInMoveToArena(self, session);
  return [file, self];
}

export function fileInMoveToArena(self: FileInGrowable, session: Pinned<Session>): Pinned<FileInInArena> {
  return fileInMoveToArenaWith(self, session, pinned(LazyCells.default2()));
}

function fileInMoveToArenaWith(self: FileInGrowable, session: Pinned<Session>, cells: Pinned<LazyCells>): Pinned<FileInInArena> {
  // Most callers drop the comments at once, so they get a block of their own.
  const comments = pinned(self.comments.taken());
  const block = pinned(ListBlock.default());
  const on = shelves();
  const { kind: x, isJs: x2, isFlow: x3 } = self;
  const checkDirective = self.checkDirective;
  const { isForcedModule: x4, isScriptForProject: x5, isScriptWithCode: x6, runsBesideLoader: x7 } = self;
  const unknownImportsOfTexts = fewToArena(self.unknownImportsOfTexts);
  const importedRequires = fewToArena(self.importedRequires);
  const placesOfImportedRequires = fewToArena(self.placesOfImportedRequires);
  const importedConstants = fewToArena(self.importedConstants);
  const textsOfDataFiles = fewToArena(self.textsOfDataFiles);
  const importedFileChangers = fewToArena(self.importedFileChangers);
  const textsOfOtherFiles = fewToArena(self.textsOfOtherFiles);
  const exportsThatOthersTouch = fewToArena(self.exportsThatOthersTouch);
  const textsWrittenByLoader = fewToArena(self.textsWrittenByLoader);
  const functionsWrittenByLoader = fewToArena(self.functionsWrittenByLoader);
  const replacedEvaluations = fewToArena(self.replacedEvaluations);
  const knownEvaluations = fewToArena(self.knownEvaluations);
  const settledEvals = fewToArena(self.settledEvals);
  const copiedFactories = fewToArena(self.copiedFactories);
  const { hasModuleSyntax: x22, hasErrors: x23, ranOutOfStack: x24 } = self;
  const decorators = fewToArena(self.decorators);
  const { legacyDecorators: x26, mayBindAParameterTwice: x27, rareSyntax: x28 } = self;
  const x29 = self.diagnostics.length === 0;
  const diagnostics: Cow<Lasting<Diagnostic[]>, Pinned<Records<Diagnostic>>> = x29
    ? { kind: CowKind.Borrowed, value: [] }
    : { kind: CowKind.Owned, value: pinned(self.diagnostics.taken()) };
  const { hasParseDiagnostics: x30, syntaxErrors: x31, errorPos: x32, sourceLen: x33, text: old } = self;
  self.text = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
  const body = self.body;
  const references = fewToArena(self.references);
  const commentDirectives = fewToArena(self.commentDirectives);
  const ignoreComments = fewToArena(self.ignoreComments);
  const comments2 = block.take(on.comments, self.comments);
  const mentioned = block.take(on.longs, self.mentioned);
  const withBodies = fewToArena(self.withBodies);
  const detachedSemicolons = fewToArena(self.detachedSemicolons);
  const bodyStarts = block.take(on.pairs, self.bodyStarts);
  const afterSkipped = fewToArena(self.afterSkipped);
  const modifiersOfParams = block.take(on.modifierSpans, self.modifiersOfParams);
  const modifiersOfStmts = block.take(on.modifierSpansOfStmts, self.modifiersOfStmts);
  const modifiersOfProps = fewToArena(self.modifiersOfProps);
  const unclosedLiterals = fewToArena(self.unclosedLiterals);
  const strayDecorators = fewToArena(self.strayDecorators);
  const specifierUses = block.take(on.specifierUses, self.specifierUses);
  const deferredImportCalls = fewToArena(self.deferredImportCalls);
  const importCallTypeArgs = fewToArena(self.importCallTypeArgs);
  const importAttributes = fewToArena(self.importAttributes);
  const specifierExpressions = fewToArena(self.specifierExpressions);
  const exportsFromExpressions = fewToArena(self.exportsFromExpressions);
  const parens = block.take(on.triples, self.parens);
  const nonNullEnds = fewToArena(self.nonNullEnds);
  const farNames = fewToArena(self.farNames);
  const taggedTemplates = fewToArena(self.taggedTemplates);
  const jsxExpressions = block.take(on.triples, self.jsxExpressions);
  const x51 = pinned(self.jsxPragmas.copy());
  const jsdocComments = fewToArena(self.jsdocComments);
  const jsdocAsterisks = fewToArena(self.jsdocAsterisks);
  const jsdocHosts = fewToArena(self.jsdocHosts);
  const jsdocTypes = fewToArena(self.jsdocTypes);
  const jsdocModifiers = fewToArena(self.jsdocModifiers);
  const x57 = self.jsdocMemberComments.length === 0;
  const jsdocMemberComments: Cow<Lasting<[MemberId, Bytes][]>, Pinned<Vec<[MemberId, Bytes]>>> = x57
    ? { kind: CowKind.Borrowed, value: [] }
    : { kind: CowKind.Owned, value: pinned(self.jsdocMemberComments.taken()) };
  const x58 = self.jsdocParamErrors.length === 0;
  const jsdocParamErrors: Cow<Lasting<[FnId, Pinned<Diagnostic>][]>, Pinned<Vec<[FnId, Pinned<Diagnostic>]>>> = x58
    ? { kind: CowKind.Borrowed, value: [] }
    : { kind: CowKind.Owned, value: pinned(self.jsdocParamErrors.taken()) };
  const functionsWithParamTags = fewToArena(self.functionsWithParamTags);
  const unmatchedAugmentsTags = fewToArena(self.unmatchedAugmentsTags);
  const ids = block.take(on.ids, self.ids);
  const numbers = block.take(on.numbers, self.numbers);
  const exprs = block.take(on.exprs, self.exprs);
  const stmts = block.take(on.stmts, self.stmts);
  const types = block.take(on.types, self.types);
  const pats = block.take(on.pats, self.pats);
  const patProps = block.take(on.patProps, self.patProps);
  const patElems = block.take(on.patElems, self.patElems);
  const fns = block.take(on.fns, self.fns);
  const params = block.take(on.params, self.params);
  const typeParams = block.take(on.typeParams, self.typeParams);
  const classes = block.takeClasses(self.classes);
  const interfaces = block.take(on.interfaces, self.interfaces);
  const aliases = block.take(on.aliases, self.aliases);
  const enums = self.enums.length === 0 ? null : fewToArena(self.enums);
  const enumMembers = fewToArena(self.enumMembers);
  const modules = fewToArena(self.modules);
  const members = block.take(on.members, self.members);
  const props = block.take(on.props, self.props);
  const varDecls = block.take(on.varDecls, self.varDecls);
  const calls = block.take(on.calls, self.calls);
  const cases = block.take(on.cases, self.cases);
  const jsx = self.jsx.length === 0 ? null : fewToArena(self.jsx);
  const imports = block.take(on.imports, self.imports);
  const importSpecs = block.take(on.importSpecs, self.importSpecs);
  const importEquals = fewToArena(self.importEquals);
  const exports = block.take(on.exports, self.exports);
  const exportSpecs = block.take(on.exportSpecs, self.exportSpecs);
  const tupleElems = fewToArena(self.tupleElems);
  const mapped = self.mapped.length === 0 ? null : fewToArena(self.mapped);
  const modifiers = block.take(on.modifiers, self.modifiers);
  const names = block.take(on.names, self.names);
  const x65: Lasting<u32[]> = self.bases.slice();
  const lazy = pinned(new Lazy(session, cells, ListBlock.default()));
  const keywordIdentifierPositions = fewToArena(self.keywordIdentifierPositions);
  const exprFlags = block.takeBytes(self.exprFlags);
  const templateParts = block.take(on.templateParts, self.templateParts);
  const templatePartStarts = fewToArena(self.templatePartStarts);
  const jsxAttributeTexts = fewToArena(self.jsxAttributeTexts);
  const exportStarAttributes = fewToArena(self.exportStarAttributes);
  const bigintNames = fewToArena(self.bigintNames);
  const file = pinned(
    new FileInInArena(
      exprs,
      stmts,
      types,
      fns,
      members,
      /* kind */ x,
      /* isJs */ x2,
      /* isFlow */ x3,
      checkDirective,
      /* isForcedModule */ x4,
      /* isScriptForProject */ x5,
      /* isScriptWithCode */ x6,
      /* runsBesideLoader */ x7,
      unknownImportsOfTexts,
      importedRequires,
      placesOfImportedRequires,
      importedConstants,
      textsOfDataFiles,
      importedFileChangers,
      textsOfOtherFiles,
      exportsThatOthersTouch,
      textsWrittenByLoader,
      functionsWrittenByLoader,
      replacedEvaluations,
      knownEvaluations,
      settledEvals,
      copiedFactories,
      /* hasModuleSyntax */ x22,
      /* hasErrors */ x23,
      /* ranOutOfStack */ x24,
      decorators,
      /* legacyDecorators */ x26,
      /* mayBindAParameterTwice */ x27,
      /* rareSyntax */ x28,
      diagnostics,
      /* hasParseDiagnostics */ x30,
      /* syntaxErrors */ x31,
      /* errorPos */ x32,
      /* sourceLen */ x33,
      /* text */ old,
      body,
      references,
      commentDirectives,
      ignoreComments,
      comments2,
      mentioned,
      withBodies,
      detachedSemicolons,
      bodyStarts,
      afterSkipped,
      modifiersOfParams,
      modifiersOfStmts,
      modifiersOfProps,
      unclosedLiterals,
      strayDecorators,
      specifierUses,
      deferredImportCalls,
      importCallTypeArgs,
      importAttributes,
      specifierExpressions,
      exportsFromExpressions,
      parens,
      nonNullEnds,
      farNames,
      taggedTemplates,
      jsxExpressions,
      /* jsxPragmas */ x51.moved(),
      jsdocComments,
      jsdocAsterisks,
      jsdocHosts,
      jsdocTypes,
      jsdocModifiers,
      jsdocMemberComments,
      jsdocParamErrors,
      functionsWithParamTags,
      unmatchedAugmentsTags,
      ids,
      numbers,
      pats,
      patProps,
      patElems,
      params,
      typeParams,
      classes,
      interfaces,
      aliases,
      enums,
      enumMembers,
      modules,
      props,
      varDecls,
      calls,
      cases,
      jsx,
      imports,
      importSpecs,
      importEquals,
      exports,
      exportSpecs,
      tupleElems,
      mapped,
      modifiers,
      names,
      /* bases */ x65.slice(),
      lazy.moved(),
      keywordIdentifierPositions,
      exprFlags,
      templateParts,
      templatePartStarts,
      jsxAttributeTexts,
      exportStarAttributes,
      bigintNames,
      self.isStrict,
      self.isStrictBySyntax,
    ),
  );
  file.lazy.block.become(block);
  file.comments = on.comments.copy(comments.all());
  comments.length = 0;
  self.comments.become(comments);
  return file;
}

/**
 * Returns a file that's valid as long as `self` isn't touched. The long lists stay where they are. Everything else
 * in the `File` is in `arena`, which belongs to `session`.
 */
export function fileInLend(self: FileInGrowable, session: Pinned<Session>): FileInInArena {
  self.lazy.become(LazyCells.default2());
  const { kind: x, isJs: x2, isFlow: x3 } = self;
  const checkDirective = self.checkDirective;
  const { isForcedModule: x4, isScriptForProject: x5, isScriptWithCode: x6, runsBesideLoader: x7 } = self;
  const unknownImportsOfTexts = fewToArena(self.unknownImportsOfTexts);
  const importedRequires = fewToArena(self.importedRequires);
  const placesOfImportedRequires = fewToArena(self.placesOfImportedRequires);
  const importedConstants = fewToArena(self.importedConstants);
  const textsOfDataFiles = fewToArena(self.textsOfDataFiles);
  const importedFileChangers = fewToArena(self.importedFileChangers);
  const textsOfOtherFiles = fewToArena(self.textsOfOtherFiles);
  const exportsThatOthersTouch = fewToArena(self.exportsThatOthersTouch);
  const textsWrittenByLoader = fewToArena(self.textsWrittenByLoader);
  const functionsWrittenByLoader = fewToArena(self.functionsWrittenByLoader);
  const replacedEvaluations = fewToArena(self.replacedEvaluations);
  const knownEvaluations = fewToArena(self.knownEvaluations);
  const settledEvals = fewToArena(self.settledEvals);
  const copiedFactories = fewToArena(self.copiedFactories);
  const { hasModuleSyntax: x22, hasErrors: x23, ranOutOfStack: x24 } = self;
  const decorators = fewToArena(self.decorators);
  const { legacyDecorators: x26, mayBindAParameterTwice: x27, rareSyntax: x28 } = self;
  const x29 = self.diagnostics.length === 0;
  const diagnostics: Cow<Lasting<Diagnostic[]>, Pinned<Records<Diagnostic>>> = x29
    ? { kind: CowKind.Borrowed, value: [] }
    : { kind: CowKind.Owned, value: pinned(self.diagnostics.taken()) };
  const { hasParseDiagnostics: x30, syntaxErrors: x31, errorPos: x32, sourceLen: x33, text: old } = self;
  self.text = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
  const body = self.body;
  const references = fewToArena(self.references);
  const commentDirectives = fewToArena(self.commentDirectives);
  const ignoreComments = fewToArena(self.ignoreComments);
  const withBodies = fewToArena(self.withBodies);
  const detachedSemicolons = fewToArena(self.detachedSemicolons);
  const afterSkipped = fewToArena(self.afterSkipped);
  const modifiersOfProps = fewToArena(self.modifiersOfProps);
  const unclosedLiterals = fewToArena(self.unclosedLiterals);
  const strayDecorators = fewToArena(self.strayDecorators);
  const deferredImportCalls = fewToArena(self.deferredImportCalls);
  const importCallTypeArgs = fewToArena(self.importCallTypeArgs);
  const importAttributes = fewToArena(self.importAttributes);
  const specifierExpressions = fewToArena(self.specifierExpressions);
  const exportsFromExpressions = fewToArena(self.exportsFromExpressions);
  const nonNullEnds = fewToArena(self.nonNullEnds);
  const farNames = fewToArena(self.farNames);
  const taggedTemplates = fewToArena(self.taggedTemplates);
  const x51 = pinned(self.jsxPragmas.copy());
  const jsdocComments = fewToArena(self.jsdocComments);
  const jsdocAsterisks = fewToArena(self.jsdocAsterisks);
  const jsdocHosts = fewToArena(self.jsdocHosts);
  const jsdocTypes = fewToArena(self.jsdocTypes);
  const jsdocModifiers = fewToArena(self.jsdocModifiers);
  const x57 = self.jsdocMemberComments.length === 0;
  const jsdocMemberComments: Cow<Lasting<[MemberId, Bytes][]>, Pinned<Vec<[MemberId, Bytes]>>> = x57
    ? { kind: CowKind.Borrowed, value: [] }
    : { kind: CowKind.Owned, value: pinned(self.jsdocMemberComments.taken()) };
  const x58 = self.jsdocParamErrors.length === 0;
  const jsdocParamErrors: Cow<Lasting<[FnId, Pinned<Diagnostic>][]>, Pinned<Vec<[FnId, Pinned<Diagnostic>]>>> = x58
    ? { kind: CowKind.Borrowed, value: [] }
    : { kind: CowKind.Owned, value: pinned(self.jsdocParamErrors.taken()) };
  const functionsWithParamTags = fewToArena(self.functionsWithParamTags);
  const unmatchedAugmentsTags = fewToArena(self.unmatchedAugmentsTags);
  const enums = self.enums.length === 0 ? null : fewToArena(self.enums);
  const enumMembers = fewToArena(self.enumMembers);
  const modules = fewToArena(self.modules);
  const jsx = self.jsx.length === 0 ? null : fewToArena(self.jsx);
  const importEquals = fewToArena(self.importEquals);
  const tupleElems = fewToArena(self.tupleElems);
  const mapped = self.mapped.length === 0 ? null : fewToArena(self.mapped);
  const x65: Lasting<u32[]> = self.bases.slice();
  const lazy = pinned(new Lazy(session, self.lazy, ListBlock.default()));
  const keywordIdentifierPositions = fewToArena(self.keywordIdentifierPositions);
  const templatePartStarts = fewToArena(self.templatePartStarts);
  const jsxAttributeTexts = fewToArena(self.jsxAttributeTexts);
  const exportStarAttributes = fewToArena(self.exportStarAttributes);
  const bigintNames = fewToArena(self.bigintNames);
  return new FileInInArena(
    self.exprs.all(),
    self.stmts.all(),
    self.types.all(),
    self.fns.all(),
    self.members.all(),
    /* kind */ x,
    /* isJs */ x2,
    /* isFlow */ x3,
    checkDirective,
    /* isForcedModule */ x4,
    /* isScriptForProject */ x5,
    /* isScriptWithCode */ x6,
    /* runsBesideLoader */ x7,
    unknownImportsOfTexts,
    importedRequires,
    placesOfImportedRequires,
    importedConstants,
    textsOfDataFiles,
    importedFileChangers,
    textsOfOtherFiles,
    exportsThatOthersTouch,
    textsWrittenByLoader,
    functionsWrittenByLoader,
    replacedEvaluations,
    knownEvaluations,
    settledEvals,
    copiedFactories,
    /* hasModuleSyntax */ x22,
    /* hasErrors */ x23,
    /* ranOutOfStack */ x24,
    decorators,
    /* legacyDecorators */ x26,
    /* mayBindAParameterTwice */ x27,
    /* rareSyntax */ x28,
    diagnostics,
    /* hasParseDiagnostics */ x30,
    /* syntaxErrors */ x31,
    /* errorPos */ x32,
    /* sourceLen */ x33,
    /* text */ old,
    body,
    references,
    commentDirectives,
    ignoreComments,
    self.comments.all(),
    self.mentioned.all(),
    withBodies,
    detachedSemicolons,
    self.bodyStarts.all(),
    afterSkipped,
    self.modifiersOfParams.all(),
    self.modifiersOfStmts.all(),
    modifiersOfProps,
    unclosedLiterals,
    strayDecorators,
    self.specifierUses.all(),
    deferredImportCalls,
    importCallTypeArgs,
    importAttributes,
    specifierExpressions,
    exportsFromExpressions,
    self.parens.all(),
    nonNullEnds,
    farNames,
    taggedTemplates,
    self.jsxExpressions.all(),
    /* jsxPragmas */ x51.moved(),
    jsdocComments,
    jsdocAsterisks,
    jsdocHosts,
    jsdocTypes,
    jsdocModifiers,
    jsdocMemberComments,
    jsdocParamErrors,
    functionsWithParamTags,
    unmatchedAugmentsTags,
    self.ids.all(),
    self.numbers.all(),
    self.pats.all(),
    self.patProps.all(),
    self.patElems.all(),
    self.params.all(),
    self.typeParams.all(),
    self.classes.all(),
    self.interfaces.all(),
    self.aliases.all(),
    enums,
    enumMembers,
    modules,
    self.props.all(),
    self.varDecls.all(),
    self.calls.all(),
    self.cases.all(),
    jsx,
    self.imports.all(),
    self.importSpecs.all(),
    importEquals,
    self.exports.all(),
    self.exportSpecs.all(),
    tupleElems,
    mapped,
    self.modifiers.all(),
    self.names.all(),
    /* bases */ x65.slice(),
    lazy.moved(),
    keywordIdentifierPositions,
    self.exprFlags.bytes(),
    self.templateParts.all(),
    templatePartStarts,
    jsxAttributeTexts,
    exportStarAttributes,
    bigintNames,
    self.isStrict,
    self.isStrictBySyntax,
  );
}

/** A copy of `file` that can grow. Every list keeps its order, so every id keeps its meaning. */
export function fileInFromFile(file: Pinned<FileInInArena>): FileInGrowable {
  const list = file.unknownImportsOfTexts;
  const x = pinned(vecCopied<ImportedName>(list !== null ? list.all() : []));
  const importedRequires = file.importedRequires;
  const x2 = pinned(vecCopied<ImportedRequire>(importedRequires !== null ? importedRequires.all() : []));
  const placesOfImportedRequires = file.placesOfImportedRequires;
  const x3 = pinned(vecCopied<u32>(placesOfImportedRequires !== null ? placesOfImportedRequires.all() : []));
  const importedConstants = file.importedConstants;
  const x4 = pinned(vecCopied<ImportedConstant>(importedConstants !== null ? importedConstants.all() : []));
  const textsOfDataFiles = file.textsOfDataFiles;
  const x5 = pinned(vecCopied<TextOfDataFile>(textsOfDataFiles !== null ? textsOfDataFiles.all() : []));
  const importedFileChangers = file.importedFileChangers;
  const x6 = pinned(vecCopied<ImportedFileChanger>(importedFileChangers !== null ? importedFileChangers.all() : []));
  const textsOfOtherFiles = file.textsOfOtherFiles;
  const x7 = pinned(vecCopied<TextOfOtherFile>(textsOfOtherFiles !== null ? textsOfOtherFiles.all() : []));
  const exportsThatOthersTouch = file.exportsThatOthersTouch;
  const x8 = pinned(vecCopied<u32>(exportsThatOthersTouch !== null ? exportsThatOthersTouch.all() : []));
  const textsWrittenByLoader = file.textsWrittenByLoader;
  const x9 = pinned(vecCopied<TextWrittenByLoader>(textsWrittenByLoader !== null ? textsWrittenByLoader.all() : []));
  const functionsWrittenByLoader = file.functionsWrittenByLoader;
  const x10 = pinned(vecCopied<FunctionWrittenByLoader>(functionsWrittenByLoader !== null ? functionsWrittenByLoader.all() : []));
  const replacedEvaluations = file.replacedEvaluations;
  const x11 = pinned(vecCopied<ReplacedEvaluation>(replacedEvaluations !== null ? replacedEvaluations.all() : []));
  const knownEvaluations = file.knownEvaluations;
  const x12 = pinned(vecCopied<KnownEvaluation>(knownEvaluations !== null ? knownEvaluations.all() : []));
  const settledEvals = file.settledEvals;
  const x13 = pinned(vecCopied<u32>(settledEvals !== null ? settledEvals.all() : []));
  const copiedFactories = file.copiedFactories;
  const x14 = pinned(vecCopied<CopiedFactory>(copiedFactories !== null ? copiedFactories.all() : []));
  const decorators = file.decorators;
  const x15 = pinned(vecCopied<[DecoratorOwner, u32]>(decorators !== null ? decorators.all() : []));
  const all = cowDeref<Diagnostic, Records<Diagnostic>>(file.diagnostics);
  const references = file.references;
  const x16 = pinned(vecCopied<[ReferenceKind, u32, u32, ResolutionMode]>(references !== null ? references.all() : []));
  const commentDirectives = file.commentDirectives;
  const x17 = pinned(vecCopied<CommentDirective>(commentDirectives !== null ? commentDirectives.all() : []));
  const ignoreComments = file.ignoreComments;
  const x18 = pinned(vecCopied<[u32, u32]>(ignoreComments !== null ? ignoreComments.all() : []));
  const withBodies = file.withBodies;
  const x19 = pinned(vecCopied<[u32, u32]>(withBodies !== null ? withBodies.all() : []));
  const detachedSemicolons = file.detachedSemicolons;
  const x20 = pinned(vecCopied<[u32, u32]>(detachedSemicolons !== null ? detachedSemicolons.all() : []));
  const afterSkipped = file.afterSkipped;
  const x21 = pinned(vecCopied<u32>(afterSkipped !== null ? afterSkipped.all() : []));
  const modifiersOfProps = file.modifiersOfProps;
  const x22 = pinned(vecCopied<[u32, Span<ModifierId>]>(modifiersOfProps !== null ? modifiersOfProps.all() : []));
  const unclosedLiterals = file.unclosedLiterals;
  const x23 = pinned(vecCopied<[u32, u32]>(unclosedLiterals !== null ? unclosedLiterals.all() : []));
  const strayDecorators = file.strayDecorators;
  const x24 = pinned(vecCopied<[u32, u32]>(strayDecorators !== null ? strayDecorators.all() : []));
  const deferredImportCalls = file.deferredImportCalls;
  const x25 = pinned(vecCopied<[u32, u32]>(deferredImportCalls !== null ? deferredImportCalls.all() : []));
  const importCallTypeArgs = file.importCallTypeArgs;
  const x26 = pinned(vecCopied<[u32, IdList<TypeNodeId>]>(importCallTypeArgs !== null ? importCallTypeArgs.all() : []));
  const importAttributes = file.importAttributes;
  const x27 = pinned(vecCopied<[u32, u32]>(importAttributes !== null ? importAttributes.all() : []));
  const specifierExpressions = file.specifierExpressions;
  const x28 = pinned(vecCopied<u32>(specifierExpressions !== null ? specifierExpressions.all() : []));
  const exportsFromExpressions = file.exportsFromExpressions;
  const x29 = pinned(vecCopied<[u32, u32]>(exportsFromExpressions !== null ? exportsFromExpressions.all() : []));
  const nonNullEnds = file.nonNullEnds;
  const x30 = pinned(vecCopied<[u32, u32]>(nonNullEnds !== null ? nonNullEnds.all() : []));
  const farNames = file.farNames;
  const x31 = pinned(vecCopied<[u32, u32]>(farNames !== null ? farNames.all() : []));
  const taggedTemplates = file.taggedTemplates;
  const x32 = pinned(vecCopied<[u32, u32]>(taggedTemplates !== null ? taggedTemplates.all() : []));
  const jsdocComments = file.jsdocComments;
  const x33 = pinned(vecCopied<[u32, u32]>(jsdocComments !== null ? jsdocComments.all() : []));
  const jsdocAsterisks = file.jsdocAsterisks;
  const x34 = pinned(vecCopied<u32>(jsdocAsterisks !== null ? jsdocAsterisks.all() : []));
  const jsdocHosts = file.jsdocHosts;
  const x35 = pinned(vecCopied<JsDocHost>(jsdocHosts !== null ? jsdocHosts.all() : []));
  const jsdocTypes = file.jsdocTypes;
  const x36 = pinned(vecCopied<[JsDocTypeOwner, u32]>(jsdocTypes !== null ? jsdocTypes.all() : []));
  const jsdocModifiers = file.jsdocModifiers;
  const x37 = pinned(vecCopied<[u32, u32]>(jsdocModifiers !== null ? jsdocModifiers.all() : []));
  const functionsWithParamTags = file.functionsWithParamTags;
  const x38 = pinned(vecCopied<u32>(functionsWithParamTags !== null ? functionsWithParamTags.all() : []));
  const unmatchedAugmentsTags = file.unmatchedAugmentsTags;
  const x39 = pinned(vecCopied<[u32, u32]>(unmatchedAugmentsTags !== null ? unmatchedAugmentsTags.all() : []));
  const enums = file.enums;
  const x40 = pinned(vecCopied<Enum>(enums !== null ? enums.all() : []));
  const enumMembers = file.enumMembers;
  const x41 = pinned(vecCopied<EnumMember>(enumMembers !== null ? enumMembers.all() : []));
  const modules = file.modules;
  const x42 = pinned(vecCopied<Module>(modules !== null ? modules.all() : []));
  const jsx = file.jsx;
  const x43 = pinned(vecCopied<Jsx>(jsx !== null ? jsx.all() : []));
  const importEquals = file.importEquals;
  const x44 = pinned(vecCopied<ImportEquals>(importEquals !== null ? importEquals.all() : []));
  const tupleElems = file.tupleElems;
  const x45 = pinned(vecCopied<TupleElem>(tupleElems !== null ? tupleElems.all() : []));
  const mapped = file.mapped;
  const x46 = pinned(vecCopied<Mapped>(mapped !== null ? mapped.all() : []));
  const keywordIdentifierPositions = file.keywordIdentifierPositions;
  const x47 = pinned(vecCopied<u32>(keywordIdentifierPositions !== null ? keywordIdentifierPositions.all() : []));
  const templatePartStarts = file.templatePartStarts;
  const x48 = pinned(vecCopied<[u32, u32]>(templatePartStarts !== null ? templatePartStarts.all() : []));
  const jsxAttributeTexts = file.jsxAttributeTexts;
  const x49 = pinned(vecCopied<[u32, u32]>(jsxAttributeTexts !== null ? jsxAttributeTexts.all() : []));
  const exportStarAttributes = file.exportStarAttributes;
  const x50 = pinned(vecCopied<[u32, u32]>(exportStarAttributes !== null ? exportStarAttributes.all() : []));
  const { bigintNames: list2, kind, isJs, isFlow } = file;
  const checkDirective = file.checkDirective;
  const {
    isForcedModule,
    isScriptForProject,
    isScriptWithCode,
    runsBesideLoader,
    hasModuleSyntax,
    hasErrors,
    ranOutOfStack,
    legacyDecorators,
    mayBindAParameterTwice,
    rareSyntax,
  } = file;
  const diagnostics = pinned(recordsOver<Diagnostic>(recordsMade<Diagnostic>(all.length, i => pinned(all[i].clone()))));
  const { hasParseDiagnostics, syntaxErrors, errorPos, sourceLen } = file;
  const text: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: pinned(Buf.of(cowDeref_U8s(file.text))) };
  const body = file.body;
  const comments = pinned(vecCopied<Comment>(file.comments));
  const mentioned = pinned(vecCopied<u64>(file.mentioned));
  const bodyStarts = pinned(vecCopied<[u32, u32]>(file.bodyStarts));
  const modifiersOfParams = pinned(vecCopied<Span<ModifierId>>(file.modifiersOfParams));
  const modifiersOfStmts = pinned(vecCopied<[u32, Span<ModifierId>]>(file.modifiersOfStmts));
  const specifierUses = pinned(vecCopied<SpecifierUse>(file.specifierUses));
  const parens = pinned(vecCopied<[u32, u32, u32]>(file.parens));
  const jsxExpressions = pinned(vecCopied<[u32, u32, u32]>(file.jsxExpressions));
  const jsxPragmas = pinned(file.jsxPragmas.copy());
  const jsdocMemberComments = pinned(
    vecOf<[u32, Bytes]>(cowDeref<[MemberId, Bytes]>(file.jsdocMemberComments).map(x => [x[0], kept(x[1])])),
  );
  const jsdocParamErrors = pinned(
    vecOf<[u32, Pinned<Diagnostic>]>(cowDeref<[FnId, Pinned<Diagnostic>]>(file.jsdocParamErrors).map(x => [x[0], pinned(x[1].clone())])),
  );
  const ids = pinned(vecCopied<u32>(file.ids));
  const numbers = pinned(vecCopied<number>(file.numbers));
  const exprs = pinned(vecCopied<Expr>(file.exprs));
  const stmts = pinned(vecCopied<Stmt>(file.stmts));
  const types = pinned(vecCopied<TypeNode>(file.types));
  const pats = pinned(vecCopied<Pat>(file.pats));
  const patProps = pinned(vecCopied<PatProp>(file.patProps));
  const patElems = pinned(vecCopied<PatElem>(file.patElems));
  const fns = pinned(vecCopied<Func>(file.fns));
  const params = pinned(vecCopied<Param>(file.params));
  const typeParams = pinned(vecCopied<TypeParam>(file.typeParams));
  const classes = pinned(recordsOver<Class>(recordsMade<Class>(file.classes.length, i => pinned(file.classes[i].copy()))));
  const interfaces = pinned(vecCopied<Interface>(file.interfaces));
  const aliases = pinned(vecCopied<Alias>(file.aliases));
  const members = pinned(vecCopied<Member>(file.members));
  const props = pinned(vecCopied<Prop>(file.props));
  const varDecls = pinned(vecCopied<VarDecl>(file.varDecls));
  const calls = pinned(vecCopied<Call>(file.calls));
  const cases = pinned(vecCopied<Case>(file.cases));
  const imports = pinned(vecCopied<Import>(file.imports));
  const importSpecs = pinned(vecCopied<ImportSpec>(file.importSpecs));
  const exports = pinned(vecCopied<Export>(file.exports));
  const exportSpecs = pinned(vecCopied<ExportSpec>(file.exportSpecs));
  const modifiers = pinned(vecCopied<Modifier>(file.modifiers));
  const names = pinned(vecCopied<Name>(file.names));
  const bases: Lasting<u32[]> = file.bases.slice();
  const exprFlags = pinned(Buf.of(file.exprFlags));
  const templateParts = pinned(vecCopied<TemplatePart>(file.templateParts));
  const bigintNames = pinned(vecCopied<[u32, u32]>(list2 !== null ? list2.all() : []));
  const { isStrict, isStrictBySyntax } = file;
  return new FileInGrowable(
    exprs.moved(),
    stmts.moved(),
    types.moved(),
    fns.moved(),
    members.moved(),
    kind,
    isJs,
    isFlow,
    checkDirective,
    isForcedModule,
    isScriptForProject,
    isScriptWithCode,
    runsBesideLoader,
    /* unknownImportsOfTexts */ x.moved(),
    /* importedRequires */ x2.moved(),
    /* placesOfImportedRequires */ x3.moved(),
    /* importedConstants */ x4.moved(),
    /* textsOfDataFiles */ x5.moved(),
    /* importedFileChangers */ x6.moved(),
    /* textsOfOtherFiles */ x7.moved(),
    /* exportsThatOthersTouch */ x8.moved(),
    /* textsWrittenByLoader */ x9.moved(),
    /* functionsWrittenByLoader */ x10.moved(),
    /* replacedEvaluations */ x11.moved(),
    /* knownEvaluations */ x12.moved(),
    /* settledEvals */ x13.moved(),
    /* copiedFactories */ x14.moved(),
    hasModuleSyntax,
    hasErrors,
    ranOutOfStack,
    /* decorators */ x15.moved(),
    legacyDecorators,
    mayBindAParameterTwice,
    rareSyntax,
    diagnostics.moved(),
    hasParseDiagnostics,
    syntaxErrors,
    errorPos,
    sourceLen,
    text,
    body,
    /* references */ x16.moved(),
    /* commentDirectives */ x17.moved(),
    /* ignoreComments */ x18.moved(),
    comments.moved(),
    mentioned.moved(),
    /* withBodies */ x19.moved(),
    /* detachedSemicolons */ x20.moved(),
    bodyStarts.moved(),
    /* afterSkipped */ x21.moved(),
    modifiersOfParams.moved(),
    modifiersOfStmts.moved(),
    /* modifiersOfProps */ x22.moved(),
    /* unclosedLiterals */ x23.moved(),
    /* strayDecorators */ x24.moved(),
    specifierUses.moved(),
    /* deferredImportCalls */ x25.moved(),
    /* importCallTypeArgs */ x26.moved(),
    /* importAttributes */ x27.moved(),
    /* specifierExpressions */ x28.moved(),
    /* exportsFromExpressions */ x29.moved(),
    parens.moved(),
    /* nonNullEnds */ x30.moved(),
    /* farNames */ x31.moved(),
    /* taggedTemplates */ x32.moved(),
    jsxExpressions.moved(),
    jsxPragmas.moved(),
    /* jsdocComments */ x33.moved(),
    /* jsdocAsterisks */ x34.moved(),
    /* jsdocHosts */ x35.moved(),
    /* jsdocTypes */ x36.moved(),
    /* jsdocModifiers */ x37.moved(),
    jsdocMemberComments.moved(),
    jsdocParamErrors.moved(),
    /* functionsWithParamTags */ x38.moved(),
    /* unmatchedAugmentsTags */ x39.moved(),
    ids.moved(),
    numbers.moved(),
    pats.moved(),
    patProps.moved(),
    patElems.moved(),
    params.moved(),
    typeParams.moved(),
    classes.moved(),
    interfaces.moved(),
    aliases.moved(),
    /* enums */ x40.moved(),
    /* enumMembers */ x41.moved(),
    /* modules */ x42.moved(),
    props.moved(),
    varDecls.moved(),
    calls.moved(),
    cases.moved(),
    /* jsx */ x43.moved(),
    imports.moved(),
    importSpecs.moved(),
    /* importEquals */ x44.moved(),
    exports.moved(),
    exportSpecs.moved(),
    /* tupleElems */ x45.moved(),
    /* mapped */ x46.moved(),
    modifiers.moved(),
    names.moved(),
    bases.slice(),
    LazyCells.default2(),
    /* keywordIdentifierPositions */ x47.moved(),
    exprFlags.moved(),
    templateParts.moved(),
    /* templatePartStarts */ x48.moved(),
    /* jsxAttributeTexts */ x49.moved(),
    /* exportStarAttributes */ x50.moved(),
    bigintNames.moved(),
    isStrict,
    isStrictBySyntax,
  );
}

/** Takes the positions of the early errors in the texts of `knownEvaluations`. */
export function fileInSetEarlyErrorsInEvaluations(self: Pinned<FileInInArena>, positions: Lasting<u32[]>): void {
  makeOnce(self.lazy.cells.earlyErrorsInEvaluationsAt, 0, () => positions);
  catchUp();
}

/**
 * Returns the same file for a program that shares it with others. The lists of nodes stay where they are, and
 * on-demand data is computed once for all programs. Everything else in the `File` is in `arena`, which belongs to
 * `session`.
 */
export function fileInShare(self: Pinned<FileInInArena>, session: Pinned<Session>): Pinned<FileInInArena> {
  const { kind: x, isJs: x2, isFlow: x3 } = self;
  const checkDirective = self.checkDirective;
  const { isForcedModule: x4, isScriptForProject: x5, isScriptWithCode: x6, runsBesideLoader: x7, unknownImportsOfTexts: list } = self;
  const all: Lasting<ImportedName[]> = list !== null ? list.all() : [];
  const unknownImportsOfTexts = arenaFewFromIterIn(all);
  const importedRequires = self.importedRequires;
  const importedRequires2: Lasting<ImportedRequire[]> = importedRequires !== null ? importedRequires.all() : [];
  const fromIter = arenaFewFromIterIn(importedRequires2);
  const placesOfImportedRequires = self.placesOfImportedRequires;
  const all2: Lasting<u32[]> = placesOfImportedRequires !== null ? placesOfImportedRequires.all() : [];
  const iterIn = arenaFewFromIterIn(all2);
  const importedConstants = self.importedConstants;
  const importedConstants2: Lasting<ImportedConstant[]> = importedConstants !== null ? importedConstants.all() : [];
  const fromIterIn2 = arenaFewFromIterIn(importedConstants2);
  const textsOfDataFiles = self.textsOfDataFiles;
  const textOfDataFiles: Lasting<TextOfDataFile[]> = textsOfDataFiles !== null ? textsOfDataFiles.all() : [];
  const textOfDataFilesFromIterIn = arenaFewFromIterIn(textOfDataFiles);
  const importedFileChangers = self.importedFileChangers;
  const importedFileChangers2: Lasting<ImportedFileChanger[]> = importedFileChangers !== null ? importedFileChangers.all() : [];
  const fromIterIn3 = arenaFewFromIterIn(importedFileChangers2);
  const textsOfOtherFiles = self.textsOfOtherFiles;
  const textOfOtherFiles: Lasting<TextOfOtherFile[]> = textsOfOtherFiles !== null ? textsOfOtherFiles.all() : [];
  const textOfOtherFilesFromIterIn = arenaFewFromIterIn(textOfOtherFiles);
  const exportsThatOthersTouch = self.exportsThatOthersTouch;
  const all3: Lasting<u32[]> = exportsThatOthersTouch !== null ? exportsThatOthersTouch.all() : [];
  const atoms = arenaFewFromIterIn(all3);
  const textsWrittenByLoader = self.textsWrittenByLoader;
  const textWrittenByLoaders: Lasting<TextWrittenByLoader[]> = textsWrittenByLoader !== null ? textsWrittenByLoader.all() : [];
  const fromIterIn4 = arenaFewFromIterIn(textWrittenByLoaders);
  const functionsWrittenByLoader = self.functionsWrittenByLoader;
  const functionWrittenByLoaders: Lasting<FunctionWrittenByLoader[]> =
    functionsWrittenByLoader !== null ? functionsWrittenByLoader.all() : [];
  const fromIterIn5 = arenaFewFromIterIn(functionWrittenByLoaders);
  const replacedEvaluations = self.replacedEvaluations;
  const replacedEvaluations2: Lasting<ReplacedEvaluation[]> = replacedEvaluations !== null ? replacedEvaluations.all() : [];
  const fromIterIn6 = arenaFewFromIterIn(replacedEvaluations2);
  const knownEvaluations = self.knownEvaluations;
  const knownEvaluations2: Lasting<KnownEvaluation[]> = knownEvaluations !== null ? knownEvaluations.all() : [];
  const fromIterIn7 = arenaFewFromIterIn(knownEvaluations2);
  const settledEvals = self.settledEvals;
  const all4: Lasting<u32[]> = settledEvals !== null ? settledEvals.all() : [];
  const callIds = arenaFewFromIterIn(all4);
  const copiedFactories = self.copiedFactories;
  const copiedFactorys: Lasting<CopiedFactory[]> = copiedFactories !== null ? copiedFactories.all() : [];
  const copiedFactorysFromIterIn = arenaFewFromIterIn(copiedFactorys);
  const { hasModuleSyntax: x8, hasErrors: x9, ranOutOfStack: x10, decorators: list2 } = self;
  const decoratorOwners: Lasting<[DecoratorOwner, u32][]> = list2 !== null ? list2.all() : [];
  const decorators = arenaFewFromIterIn(decoratorOwners);
  const { legacyDecorators: x11, mayBindAParameterTwice: x12, rareSyntax: x13 } = self;
  const diagnostics: Cow<Lasting<Diagnostic[]>, Pinned<Records<Diagnostic>>> = {
    kind: CowKind.Borrowed,
    value: cowDeref<Diagnostic, Records<Diagnostic>>(self.diagnostics),
  };
  const { hasParseDiagnostics: x14, syntaxErrors: x15, errorPos: x16, sourceLen: x17 } = self;
  const text: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: cowDeref_U8s(self.text) };
  const { body: x18, references: list3 } = self;
  const referenceKinds: Lasting<[ReferenceKind, u32, u32, ResolutionMode][]> = list3 !== null ? list3.all() : [];
  const references: Pinned<Vec<[ReferenceKind, SemaAtom, u32, ResolutionMode]>> | null = arenaFewFromIterIn(referenceKinds);
  const commentDirectives = self.commentDirectives;
  const commentDirectives2: Lasting<CommentDirective[]> = commentDirectives !== null ? commentDirectives.all() : [];
  const fromIterIn8 = arenaFewFromIterIn(commentDirectives2);
  const ignoreComments = self.ignoreComments;
  const all5: Lasting<[u32, u32][]> = ignoreComments !== null ? ignoreComments.all() : [];
  const fromIterIn9 = arenaFewFromIterIn(all5);
  const withBodies = self.withBodies;
  const all6: Lasting<[u32, u32][]> = withBodies !== null ? withBodies.all() : [];
  const fromIterIn10 = arenaFewFromIterIn(all6);
  const detachedSemicolons = self.detachedSemicolons;
  const all7: Lasting<[u32, u32][]> = detachedSemicolons !== null ? detachedSemicolons.all() : [];
  const fromIterIn11 = arenaFewFromIterIn(all7);
  const afterSkipped = self.afterSkipped;
  const all8: Lasting<u32[]> = afterSkipped !== null ? afterSkipped.all() : [];
  const fromIterIn12 = arenaFewFromIterIn(all8);
  const modifiersOfProps = self.modifiersOfProps;
  const spans: Lasting<[u32, Span<ModifierId>][]> = modifiersOfProps !== null ? modifiersOfProps.all() : [];
  const propIds = arenaFewFromIterIn(spans);
  const unclosedLiterals = self.unclosedLiterals;
  const all9: Lasting<[u32, u32][]> = unclosedLiterals !== null ? unclosedLiterals.all() : [];
  const fromIterIn13 = arenaFewFromIterIn(all9);
  const strayDecorators = self.strayDecorators;
  const all10: Lasting<[u32, u32][]> = strayDecorators !== null ? strayDecorators.all() : [];
  const fromIterIn14 = arenaFewFromIterIn(all10);
  const deferredImportCalls = self.deferredImportCalls;
  const all11: Lasting<[u32, u32][]> = deferredImportCalls !== null ? deferredImportCalls.all() : [];
  const exprIds = arenaFewFromIterIn(all11);
  const importCallTypeArgs = self.importCallTypeArgs;
  const idLists: Lasting<[u32, IdList<TypeNodeId>][]> = importCallTypeArgs !== null ? importCallTypeArgs.all() : [];
  const idListsFromIterIn = arenaFewFromIterIn(idLists);
  const importAttributes = self.importAttributes;
  const all12: Lasting<[u32, u32][]> = importAttributes !== null ? importAttributes.all() : [];
  const fromIterIn15 = arenaFewFromIterIn(all12);
  const specifierExpressions = self.specifierExpressions;
  const all13: Lasting<u32[]> = specifierExpressions !== null ? specifierExpressions.all() : [];
  const fromIterIn16 = arenaFewFromIterIn(all13);
  const exportsFromExpressions = self.exportsFromExpressions;
  const all14: Lasting<[u32, u32][]> = exportsFromExpressions !== null ? exportsFromExpressions.all() : [];
  const stmtIds = arenaFewFromIterIn(all14);
  const nonNullEnds = self.nonNullEnds;
  const all15: Lasting<[u32, u32][]> = nonNullEnds !== null ? nonNullEnds.all() : [];
  const fromIterIn17 = arenaFewFromIterIn(all15);
  const farNames = self.farNames;
  const all16: Lasting<[u32, u32][]> = farNames !== null ? farNames.all() : [];
  const fromIterIn18 = arenaFewFromIterIn(all16);
  const taggedTemplates = self.taggedTemplates;
  const all17: Lasting<[u32, u32][]> = taggedTemplates !== null ? taggedTemplates.all() : [];
  const fromIterIn19 = arenaFewFromIterIn(all17);
  const x19 = pinned(self.jsxPragmas.copy());
  const jsdocComments = self.jsdocComments;
  const all18: Lasting<[u32, u32][]> = jsdocComments !== null ? jsdocComments.all() : [];
  const fromIterIn20 = arenaFewFromIterIn(all18);
  const jsdocAsterisks = self.jsdocAsterisks;
  const all19: Lasting<u32[]> = jsdocAsterisks !== null ? jsdocAsterisks.all() : [];
  const fromIterIn21 = arenaFewFromIterIn(all19);
  const jsdocHosts = self.jsdocHosts;
  const jsDocHosts: Lasting<JsDocHost[]> = jsdocHosts !== null ? jsdocHosts.all() : [];
  const jsDocHostsFromIterIn = arenaFewFromIterIn(jsDocHosts);
  const jsdocTypes = self.jsdocTypes;
  const jsDocTypeOwners: Lasting<[JsDocTypeOwner, u32][]> = jsdocTypes !== null ? jsdocTypes.all() : [];
  const jsDocTypeOwnersFromIterIn = arenaFewFromIterIn(jsDocTypeOwners);
  const jsdocModifiers = self.jsdocModifiers;
  const all20: Lasting<[u32, u32][]> = jsdocModifiers !== null ? jsdocModifiers.all() : [];
  const fromIterIn22 = arenaFewFromIterIn(all20);
  const jsdocMemberComments: Cow<Lasting<[MemberId, Bytes][]>, Pinned<Vec<[MemberId, Bytes]>>> = {
    kind: CowKind.Borrowed,
    value: cowDeref<[MemberId, Bytes]>(self.jsdocMemberComments),
  };
  const jsdocParamErrors: Cow<Lasting<[FnId, Pinned<Diagnostic>][]>, Pinned<Vec<[FnId, Pinned<Diagnostic>]>>> = {
    kind: CowKind.Borrowed,
    value: cowDeref<[FnId, Pinned<Diagnostic>]>(self.jsdocParamErrors),
  };
  const functionsWithParamTags = self.functionsWithParamTags;
  const all21: Lasting<u32[]> = functionsWithParamTags !== null ? functionsWithParamTags.all() : [];
  const fnIds = arenaFewFromIterIn(all21);
  const unmatchedAugmentsTags = self.unmatchedAugmentsTags;
  const all22: Lasting<[u32, u32][]> = unmatchedAugmentsTags !== null ? unmatchedAugmentsTags.all() : [];
  const classIds = arenaFewFromIterIn(all22);
  const enums = self.enums;
  const enums2: Lasting<Enum[]> = enums !== null ? enums.all() : [];
  const fromIterIn23 = arenaFewFromIterIn(enums2);
  const enumMembers = self.enumMembers;
  const enumMembers2: Lasting<EnumMember[]> = enumMembers !== null ? enumMembers.all() : [];
  const fromIterIn24 = arenaFewFromIterIn(enumMembers2);
  const modules = self.modules;
  const modules2: Lasting<Module[]> = modules !== null ? modules.all() : [];
  const fromIterIn25 = arenaFewFromIterIn(modules2);
  const jsx = self.jsx;
  const jsxs: Lasting<Jsx[]> = jsx !== null ? jsx.all() : [];
  const jsxsFromIterIn = arenaFewFromIterIn(jsxs);
  const importEquals = self.importEquals;
  const importEqualss: Lasting<ImportEquals[]> = importEquals !== null ? importEquals.all() : [];
  const importEqualssFromIterIn = arenaFewFromIterIn(importEqualss);
  const tupleElems = self.tupleElems;
  const tupleElems2: Lasting<TupleElem[]> = tupleElems !== null ? tupleElems.all() : [];
  const fromIterIn26 = arenaFewFromIterIn(tupleElems2);
  const mapped = self.mapped;
  const mappeds: Lasting<Mapped[]> = mapped !== null ? mapped.all() : [];
  const mappedsFromIterIn = arenaFewFromIterIn(mappeds);
  const x20: Lasting<u32[]> = self.bases.slice();
  const lazy = pinned(new Lazy(session, self.lazy.cells, ListBlock.default()));
  const keywordIdentifierPositions = self.keywordIdentifierPositions;
  const all23: Lasting<u32[]> = keywordIdentifierPositions !== null ? keywordIdentifierPositions.all() : [];
  const fromIterIn27 = arenaFewFromIterIn(all23);
  const templatePartStarts = self.templatePartStarts;
  const all24: Lasting<[u32, u32][]> = templatePartStarts !== null ? templatePartStarts.all() : [];
  const fromIterIn28 = arenaFewFromIterIn(all24);
  const jsxAttributeTexts = self.jsxAttributeTexts;
  const all25: Lasting<[u32, u32][]> = jsxAttributeTexts !== null ? jsxAttributeTexts.all() : [];
  const fromIterIn29 = arenaFewFromIterIn(all25);
  const exportStarAttributes = self.exportStarAttributes;
  const all26: Lasting<[u32, u32][]> = exportStarAttributes !== null ? exportStarAttributes.all() : [];
  const fromIterIn30 = arenaFewFromIterIn(all26);
  const list4 = self.bigintNames;
  const all27: Lasting<[u32, u32][]> = list4 !== null ? list4.all() : [];
  const bigintNames = arenaFewFromIterIn(all27);
  const { isStrict, isStrictBySyntax } = self;
  return new FileInInArena(
    self.exprs,
    self.stmts,
    self.types,
    self.fns,
    self.members,
    /* kind */ x,
    /* isJs */ x2,
    /* isFlow */ x3,
    checkDirective,
    /* isForcedModule */ x4,
    /* isScriptForProject */ x5,
    /* isScriptWithCode */ x6,
    /* runsBesideLoader */ x7,
    unknownImportsOfTexts,
    /* importedRequires */ fromIter,
    /* placesOfImportedRequires */ iterIn,
    /* importedConstants */ fromIterIn2,
    /* textsOfDataFiles */ textOfDataFilesFromIterIn,
    /* importedFileChangers */ fromIterIn3,
    /* textsOfOtherFiles */ textOfOtherFilesFromIterIn,
    /* exportsThatOthersTouch */ atoms,
    /* textsWrittenByLoader */ fromIterIn4,
    /* functionsWrittenByLoader */ fromIterIn5,
    /* replacedEvaluations */ fromIterIn6,
    /* knownEvaluations */ fromIterIn7,
    /* settledEvals */ callIds,
    /* copiedFactories */ copiedFactorysFromIterIn,
    /* hasModuleSyntax */ x8,
    /* hasErrors */ x9,
    /* ranOutOfStack */ x10,
    decorators,
    /* legacyDecorators */ x11,
    /* mayBindAParameterTwice */ x12,
    /* rareSyntax */ x13,
    diagnostics,
    /* hasParseDiagnostics */ x14,
    /* syntaxErrors */ x15,
    /* errorPos */ x16,
    /* sourceLen */ x17,
    text,
    /* body */ x18,
    references,
    /* commentDirectives */ fromIterIn8,
    /* ignoreComments */ fromIterIn9,
    self.comments,
    self.mentioned,
    /* withBodies */ fromIterIn10,
    /* detachedSemicolons */ fromIterIn11,
    self.bodyStarts,
    /* afterSkipped */ fromIterIn12,
    self.modifiersOfParams,
    self.modifiersOfStmts,
    /* modifiersOfProps */ propIds,
    /* unclosedLiterals */ fromIterIn13,
    /* strayDecorators */ fromIterIn14,
    self.specifierUses,
    /* deferredImportCalls */ exprIds,
    /* importCallTypeArgs */ idListsFromIterIn,
    /* importAttributes */ fromIterIn15,
    /* specifierExpressions */ fromIterIn16,
    /* exportsFromExpressions */ stmtIds,
    self.parens,
    /* nonNullEnds */ fromIterIn17,
    /* farNames */ fromIterIn18,
    /* taggedTemplates */ fromIterIn19,
    self.jsxExpressions,
    /* jsxPragmas */ x19.moved(),
    /* jsdocComments */ fromIterIn20,
    /* jsdocAsterisks */ fromIterIn21,
    jsDocHostsFromIterIn,
    /* jsdocTypes */ jsDocTypeOwnersFromIterIn,
    /* jsdocModifiers */ fromIterIn22,
    jsdocMemberComments,
    jsdocParamErrors,
    /* functionsWithParamTags */ fnIds,
    /* unmatchedAugmentsTags */ classIds,
    self.ids,
    self.numbers,
    self.pats,
    self.patProps,
    self.patElems,
    self.params,
    self.typeParams,
    self.classes,
    self.interfaces,
    self.aliases,
    /* enums */ fromIterIn23,
    /* enumMembers */ fromIterIn24,
    /* modules */ fromIterIn25,
    self.props,
    self.varDecls,
    self.calls,
    self.cases,
    jsxsFromIterIn,
    self.imports,
    self.importSpecs,
    importEqualssFromIterIn,
    self.exports,
    self.exportSpecs,
    /* tupleElems */ fromIterIn26,
    mappedsFromIterIn,
    self.modifiers,
    self.names,
    /* bases */ x20.slice(),
    lazy.moved(),
    /* keywordIdentifierPositions */ fromIterIn27,
    self.exprFlags,
    self.templateParts,
    /* templatePartStarts */ fromIterIn28,
    /* jsxAttributeTexts */ fromIterIn29,
    /* exportStarAttributes */ fromIterIn30,
    bigintNames,
    isStrict,
    isStrictBySyntax,
  );
}

/**
 * Returns a file without nodes. It allocates nothing, so any thread can create one for another thread's arena
 * (`Files.freeTree`). Only the thread that owns an arena can allocate in it.
 */
export function fileInEmptyIn(session: Pinned<Session>): Pinned<FileInInArena> {
  "use inline";
  const noNodes = fileInDefault();
  return fileInMoveToArenaWith(noNodes, session, EMPTY_FILE_CELLS);
}

/** False for a file that several programs share, and for one without nodes. */
export function fileInOwnsItsLists(self: Pinned<FileInInArena>): boolean {
  return !self.lazy.block.isEmpty();
}

/** Frees the long lists, which is most of the file, and leaves them empty. */
export function fileInFreeLongLists(self: Pinned<FileInInArena>): void {
  self.mentioned = [];
  self.modifiersOfParams = [];
  self.ids = [];
  self.numbers = [];
  self.exprs = [];
  self.stmts = [];
  self.types = [];
  self.pats = [];
  self.patProps = [];
  self.patElems = [];
  self.fns = [];
  self.params = [];
  self.typeParams = [];
  self.classes = [];
  self.interfaces = [];
  self.aliases = [];
  self.members = [];
  self.props = [];
  self.varDecls = [];
  self.calls = [];
  self.cases = [];
  self.imports = [];
  self.importSpecs = [];
  self.exports = [];
  self.exportSpecs = [];
  self.specifierUses = [];
  self.parens = [];
  self.jsxExpressions = [];
  self.modifiers = [];
  self.names = [];
  self.bodyStarts = [];
  self.modifiersOfStmts = [];
  self.exprFlags = fixedDefault();
  self.templateParts = [];
  self.lazy.block.become(ListBlock.default());
}

/** Drops what was computed from the file on demand. */
export function fileInClearCaches(self: Pinned<FileInInArena>): void {
  const cells = self.lazy.cells;
  cells.parentsAt[0] = null;
  cells.nearestHoldersAt[0] = null;
  cells.kindsAt[0] = null;
  cells.ownersAt[0] = null;
  cells.ambientOrTypeRangesAt[0] = null;
  cells.typeQueryRangesAt[0] = null;
  cells.classExtendsRangesAt[0] = null;
  cells.uncheckedJsdocRangesAt[0] = null;
  cells.keywordIdentifiersAt[0] = null;
  cells.hasAmbientNodesAt[0] = null;
  cells.ambientRangesHoldEveryAmbientNodeAt[0] = null;
  cells.namesThatHoldOwnRequiresAt[0] = null;
  cells.namesUsedOtherwiseThanCalledAt[0] = null;
  cells.identifiersByNameAt[0] = null;
  cells.earlyErrorsInEvaluationsAt[0] = null;
}

/** The same for what has an entry for each node. Others may be reading the file: they keep what they hold, or make it again. */
export function fileInForgetNodeTables(self: Pinned<FileInInArena>): void {
  const cells = self.lazy.cells;
  cells.parentsAt[0] = null;
  cells.nearestHoldersAt[0] = null;
  cells.kindsAt[0] = null;
}

/** `IsParenthesizedExpression` for the immediate parent of `e`. */
export function isParenthesized(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  "use inline";
  return (fileInExprFlags(hir, e) & EXPR_FLAGS_PARENTHESIZED) !== 0;
}

/** The start of the outermost parentheses around `e`, if any. */
export function openParenthesis(hir: Pinned<FileInInArena>, e: ExprId): u32 | null {
  "use inline";
  const all = parenthesesAround(hir, e);
  return all.length > 0 ? all[all.length - 1][1] : null;
}

/** `File.nonNullEnds` of `e`. */
export function nonNullEndsIn(hir: Pinned<FileInInArena>, e: ExprId): Lasting<[ExprId, u32][]> {
  const list = hir.nonNullEnds;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  const first = partitionPoint(all, 0, all.length, it => it[0] < e);
  const nonNullEnds = hir.nonNullEnds;
  const all2: Lasting<[u32, u32][]> = nonNullEnds !== null ? nonNullEnds.all() : [];
  const count = partitionPoint(all2, first, all2.length, it => it[0] === e);
  const list2 = hir.nonNullEnds;
  return subarray(list2 !== null ? list2.all() : [], first, first + count);
}

/** The parentheses around `e`, innermost first. */
export function parenthesesAround_Growable(hir: FileInGrowable, e: ExprId): Lasting<[ExprId, u32, u32][]> {
  "use inline";
  if ((fileInExprFlags_Growable(hir, e) & EXPR_FLAGS_PARENTHESIZED) !== 0) return findParenthesesAround(hir, e);
  return [];
}

/** The parentheses around `e`, innermost first. */
export function parenthesesAround(hir: Pinned<FileInInArena>, e: ExprId): Lasting<[ExprId, u32, u32][]> {
  "use inline";
  if ((fileInExprFlags(hir, e) & EXPR_FLAGS_PARENTHESIZED) !== 0) return findParenthesesAround_InArena(hir, e);
  return [];
}

function findParenthesesAround(hir: FileInGrowable, e: ExprId): Lasting<[ExprId, u32, u32][]> {
  const first = partitionPoint(hir.parens.room, 0, hir.parens.length, p => p[0] < e);
  const count = partitionPoint(hir.parens.room, first, hir.parens.length, p => p[0] === e);
  return subarray(hir.parens.room, first, first + count);
}

function findParenthesesAround_InArena(hir: Pinned<FileInInArena>, e: ExprId): Lasting<[ExprId, u32, u32][]> {
  const first = partitionPoint(hir.parens, 0, hir.parens.length, p => p[0] < e);
  const count = partitionPoint(hir.parens, first, hir.parens.length, p => p[0] === e);
  return subarray(hir.parens, first, first + count);
}

/** `node.End()` of `e`, including enclosing parentheses. */
export function endOfExpr_Growable(hir: FileInGrowable, e: ExprId): u32 {
  const all = parenthesesAround_Growable(hir, e);
  return all.length > 0 ? all[all.length - 1][2] : hir.exprs.room[e].end;
}

/** `node.End()` of `e`, including enclosing parentheses. */
export function endOfExpr(hir: Pinned<FileInInArena>, e: ExprId): u32 {
  const all = parenthesesAround(hir, e);
  return all.length > 0 ? all[all.length - 1][2] : hir.exprs[e].end;
}

/** The span of the `JsxExpression` whose entire content is `e`. */
export function jsxExpressionAround(hir: Pinned<FileInInArena>, e: ExprId): [u32, u32] | null {
  const found = searchBy(hir.jsxExpressions, x => {
    return orderOf(x[0], e);
  });
  const i = found instanceof ThrownUsize ? null : found;
  if (i !== null) return [hir.jsxExpressions[i][1], hir.jsxExpressions[i][2]];
  return null;
}

/** The start of `e`, including enclosing parentheses. */
export function startOf(hir: Pinned<FileInInArena>, e: ExprId): u32 {
  return openParenthesis(hir, e) ?? startInsideParentheses(hir, e);
}

/** `GetTokenPosOfNode`: the start of `e`, excluding parentheses around all of it. */
export function startInsideParentheses(hir: Pinned<FileInInArena>, e: ExprId): u32 {
  "use inline";
  const kind = hir.exprs[e].kind;
  if (kind.kind === ExprKindTag.Class) {
    const c = kind.value;
    // A class's decorators are part of it.
    return hir.classes[c].start;
  }
  return hir.exprs[e].pos;
}

/** `IsPrivateIdentifier` for the name at `pos`. */
export function isPrivateNameAt(hir: Pinned<FileInInArena>, pos: u32): boolean {
  "use inline";
  const all = cowDeref_U8s(hir.text);
  return pos < all.length && all[pos] === ch("#");
}

/** `IsBigIntLiteral` for the token at `pos`: a number that ends in `n`. */
export function isBigintLiteralAt(hir: Pinned<FileInInArena>, pos: u32): boolean {
  const all = cowDeref_U8s(hir.text);
  const tokenText = pos <= all.length ? cut(all, pos) : NOTHING;
  const end =
    positionFrom(0, tokenText.length, i => {
      const b = tokenText[i];
      return !isAsciiAlphanumeric(b) && b !== ch("_");
    }) ?? tokenText.length;
  return tokenText.length > 0 && isAsciiDigit(tokenText[0]) && endsWithText(cut(tokenText, 0, end), "n");
}

/** `GetFirstIdentifier`: `a` of `a.b.c`. */
export function firstIdentifier(hir: Pinned<FileInInArena>, e: ExprId): ExprId {
  for (;;) {
    const kind = fileInCheckedKind(hir, e);
    if (kind.kind !== ExprKindTag.Dot) break;
    e = kind.obj;
  }
  return e;
}

/**
 * `IsEntityNameExpression`: `a`, `a.b.c`. A missing expression is an Identifier with empty text
 * (`createMissingIdentifier`).
 */
export function isEntityNameExpression(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  if (!!isParenthesized(hir, e)) return false;
  const kind = hir.exprs[e].kind;
  return kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Missing || isPropertyAccessEntityNameExpression(hir, e);
}

/** `IsPropertyAccessEntityNameExpression` for `e` itself, ignoring enclosing parentheses. */
export function isPropertyAccessEntityNameExpression(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  const kind = fileInCheckedKind(hir, e);
  if (kind.kind === ExprKindTag.Dot) {
    const obj = kind.obj;
    if (!isPrivateNameAt(hir, fileInNamePos(hir, e)) && isEntityNameExpression(hir, obj)) return true;
  }
  return false;
}

/** `ExpressionIsAlias` */
export function expressionIsAlias(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  return isEntityNameExpression(hir, e) || (hir.exprs[e].kind.kind === ExprKindTag.Class && !isParenthesized(hir, e));
}

/** `IsStringLiteralLike` */
export function isStringLiteralLike(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  if (!!isParenthesized(hir, e)) return false;
  const kind = hir.exprs[e].kind;
  return kind.kind === ExprKindTag.String ? true : kind.kind === ExprKindTag.Template ? kind.exprs.isEmpty() : false;
}

/** `IsStringOrNumericLiteralLike` */
export function isStringOrNumericLiteralLike(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  "use inline";
  return !isParenthesized(hir, e) && isStringOrNumericLiteralLikeInParentheses(hir, e);
}

/** `IsStringOrNumericLiteralLike(SkipParentheses(e))` */
export function isStringOrNumericLiteralLikeInParentheses(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  const kind = hir.exprs[e].kind;
  if (kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.Number) return true;
  if (kind.kind === ExprKindTag.Template) return kind.exprs.isEmpty();
  return false;
}

/** `IsSignedNumericLiteral` */
export function isSignedNumericLiteral(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  if (!!isParenthesized(hir, e)) return false;
  const kind = hir.exprs[e].kind;
  return (
    kind.kind === ExprKindTag.Unary &&
    (kind.op === UnOp.Plus || kind.op === UnOp.Minus) &&
    hir.exprs[kind.operand].kind.kind === ExprKindTag.Number &&
    !isParenthesized(hir, kind.operand)
  );
}

/** `IsDynamicName` for the name `[e]`. */
export function isDynamicName(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  "use inline";
  return !isStringOrNumericLiteralLike(hir, e) && !isSignedNumericLiteral(hir, e);
}

/** `IsDottedName` */
export function isDottedName(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  const kind = fileInCheckedKind(hir, e);
  switch (kind.kind) {
    case ExprKindTag.Ident:
    case ExprKindTag.This:
    case ExprKindTag.Super:
    case ExprKindTag.NewTarget:
    case ExprKindTag.ImportMeta:
      return true;
    case ExprKindTag.Dot:
      return isDottedName(hir, kind.obj);
    default:
      return false;
  }
}

/** `isNarrowableReference` */
export function isNarrowableReference(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  for (;;) {
    const answer = narrowableReferenceStep(hir, e);
    if (!(answer instanceof ThrownExprId)) return answer;
    e = answer.error;
  }
}

/** `isNarrowableReference` of `e`, or the expression that has the same answer. */
export function narrowableReferenceStep(hir: Pinned<FileInInArena>, e: ExprId): boolean | ThrownExprId {
  "use inline";
  const kind = fileInCheckedKind(hir, e);
  switch (kind.kind) {
    case ExprKindTag.Ident:
    case ExprKindTag.This:
    case ExprKindTag.Super:
    case ExprKindTag.NewTarget:
    case ExprKindTag.ImportMeta:
      // With a literal key the object isn't checked.
      return true;
    case ExprKindTag.Dot:
      return new ThrownExprId(kind.obj);
    case ExprKindTag.NonNull:
      return new ThrownExprId(kind.value);
    case ExprKindTag.Index: {
      if (isStringOrNumericLiteralLike(hir, kind.index)) return true;
      const obj = kind.obj;
      if (isEntityNameExpression(hir, kind.index)) return new ThrownExprId(obj);
      break;
    }
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Comma) return new ThrownExprId(kind.right);
      break;
    case ExprKindTag.Assign:
      return isLeftHandSideExpression(hir, kind.target);
  }
  return false;
}

/** `IsLeftHandSideExpression` */
function isLeftHandSideExpression(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  if (isParenthesized(hir, e)) return true;
  const kind = hir.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.Fn: {
      const f = kind.value;
      return hir.fns[f].kind !== FnKind.Arrow;
    }
    case ExprKindTag.Unary:
    case ExprKindTag.Binary:
    case ExprKindTag.Assign:
    case ExprKindTag.Cond:
    case ExprKindTag.Spread:
    case ExprKindTag.Await:
    case ExprKindTag.Yield:
    case ExprKindTag.As:
    case ExprKindTag.Satisfies:
    case ExprKindTag.AsConst:
      return false;
    default:
      return true;
  }
}

/** `NodeIsPresent(node.Body())` */
export function hasBody(func: Func): boolean {
  return func.body.kind !== FnBodyKind.None;
}

/** `node.Body() != nil`: a block whose `{` is missing is a body node, though not a present one. */
export function hasBodyNode(func: Func): boolean {
  "use inline";
  return hasBody(func) || (func.flags & FLAGS_MISSING_BODY) !== 0;
}

/** `hasExportDeclarations` */
export function hasExportDeclarations(hir: Pinned<FileInInArena>, list: IdList<StmtId>): boolean {
  const range = list.range();
  const all = hir.ids;
  const [from, to] = range;
  return anyFrom(from, to, i => {
    const s = stmtIdFrom(all[i]);
    const kind = hir.stmts[s].kind;
    return (
      kind.kind === StmtKindTag.ExportNamed ||
      kind.kind === StmtKindTag.ExportStar ||
      kind.kind === StmtKindTag.ExportAssign ||
      kind.kind === StmtKindTag.ExportDefault
    );
  });
}

/** The names `pat` binds, each with its identifier pattern. */
export function namesBoundBy(hir: Pinned<FileInInArena>, pat: PatId, into: Pinned<Vec<[SemaAtom, PatId]>>): void {
  const kind = hir.pats[pat].kind;
  switch (kind.kind) {
    case PatKindTag.Missing:
      return;
    case PatKindTag.Ident: {
      const name = kind.value;
      into.push([name, pat]);
      return;
    }
    case PatKindTag.Object: {
      const props = kind.value;
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      for (let i = from; i < end; i++) {
        const p = patPropIdFrom(i);
        namesBoundBy(hir, hir.patProps[p].value, into);
      }
      return;
    }
    case PatKindTag.Array: {
      const elems = kind.value;
      const from = elems.start;
      const end = (elems.start + elems.len) >>> 0;
      for (let i = from; i < end; i++) {
        const e = patElemIdFrom(i);
        namesBoundBy(hir, hir.patElems[e].pat, into);
      }
      return;
    }
  }
}

/** `NodeFlagsNestedNamespace`: the statement `s` is the `B` of `namespace A.B`. It starts with its name. */
export function isNestedNamespace_Growable(hir: FileInGrowable, s: StmtId): boolean {
  const kind = hir.stmts.room[s].kind;
  if (kind.kind === StmtKindTag.Module) {
    const m = kind.value;
    if (hir.stmts.room[s].start === hir.modules.room[m].namePos) return true;
  }
  return false;
}

/** `NodeFlagsNestedNamespace`: the statement `s` is the `B` of `namespace A.B`. It starts with its name. */
export function isNestedNamespace(hir: Pinned<FileInInArena>, s: StmtId): boolean {
  const kind = hir.stmts[s].kind;
  if (kind.kind === StmtKindTag.Module) {
    const m = kind.value;
    const list = hir.modules;
    if (hir.stmts[s].start === (list !== null ? list.all() : [])[m].namePos) return true;
  }
  return false;
}

class Room39U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 39>) {}
}

export class ThrownClassId implements Value {
  constructor(readonly error: u32) {}
}

export class ThrownExprId implements Value {
  constructor(readonly error: u32) {}
}

export class OfCallId {
  static hashOne(self: CallId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfClassId {
  static hashOne(self: ClassId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfEnumMemberId {
  static hashOne(self: EnumMemberId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfExprId {
  static hashOne(self: ExprId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }

  static cmp(self: u32, other: u32): int {
    "use inline";
    return u32Cmp(self, other);
  }
}

export class OfFnId {
  static hashOne(self: FnId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfImportedName {
  static hashOne(self: ImportedName): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: ImportedName, other: ImportedName): boolean {
    "use inline";
    return self.eq(other);
  }
}

export class OfPatId {
  static hashOne(self: PatId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfStmtId {
  static hashOne(self: StmtId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfPropKey {
  static hashOne(self: PropKey): u64 {
    "use inline";
    return partsHashOne<PropKey>(self, propKeyHash_1525);
  }

  static eq(self: PropKey, other: PropKey): boolean {
    "use inline";
    return propKeyEq(self, other);
  }
}

export class OfTypeNodeId {
  static hashOne(self: TypeNodeId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}
