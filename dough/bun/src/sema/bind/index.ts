"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf, unreachable, wrappingSub } from "../../../rust/core.ts";
import { castSignedU32, saturatingAddU32 } from "../../../rust/integers.ts";
import { ThrownUsize, positionFrom } from "../../../rust/lists.ts";
import { defined } from "../../../rust/pointers.ts";
import { castUnsignedI32 } from "../../../rust/rare.ts";
import { Records } from "../../../rust/records.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { holdScraps, releaseScraps, scrapOfWords } from "../../../rust/scraps.ts";
import { Vec, filled, partitionPoint, pinned, roomy, searchBy, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, bitOf, catchUp, int, subarray, u64, wrapU64 } from "dough";
import {
  Binder,
  BindingKind,
  BindingStability,
  BindingTag,
  Buffers,
  CodeUnitKind,
  FUNCTION_FLAGS_HANDS_ARGUMENTS_ON,
  FUNCTION_FLAGS_HAS_ARGUMENTS_VARIABLE,
  FUNCTION_FLAGS_HAS_DIRECT_EVAL,
  FUNCTION_FLAGS_HAS_PARAMETER_EXPRESSIONS,
  FUNCTION_FLAGS_HAS_REST_PATTERN_OR_DEFAULT,
  FUNCTION_FLAGS_MAY_READ_ABOVE_ARGUMENTS,
  FUNCTION_FLAGS_MENTIONS_OWN_NAME,
  FUNCTION_FLAGS_READS_ELEMENTS_OF_ARGUMENTS,
  FUNCTION_FLAGS_USES_ARGUMENTS,
  IDENTS_IN_RUN,
  InitialState,
  ListBlock,
  NodeDataKind,
  OfTableIdAndAtomAtom,
  RuntimeBindingsIn,
  bindingFromSymbol,
  declarationSymbol,
  declarationSymbol_InArena,
  equalsBinding,
  fillIn,
  findBindingInitializer,
  findEntry,
  findSymbol,
  fnIdToNode,
  hasMappedArguments,
  replaceBuffers,
  returnBuffers,
  sharedSortUnstable3,
  shelves,
  symbolAt,
  takeBuffers,
} from "../../ahead.ts";
import { transferArena } from "../../bun-alloc/index.ts";
import { atomEq, partsHashOne, u32Cmp, u32Hash } from "../../common/answers.ts";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { type ControlFlow, ControlFlowKind } from "../../model/core/ops/control-flow.ts";
import { HashMap as HashbrownMapHashMap } from "../../model/hashbrown/map.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import { HashMap as HashMapHashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  ATOM_NONE,
  type Intern,
  KNOWN_Object,
  KNOWN_defineProperty,
  type SemaAtom,
  atomIsSome,
  computed,
  exports,
  module,
  require,
} from "../atom.ts";
import type {
  Binding,
  BindingInitializer,
  CodeUnit,
  EvalScope,
  FunctionFlags,
  PrivateName,
  PrivateNameId,
  RuntimeBindOptions,
  SymbolStore,
} from "./runtime.ts";
import { hasBit } from "./runtime/bits.ts";
import type { RuntimeTablesInGrowable, RuntimeTablesInInArena } from "./runtime/storage.ts";
import type { StoreCandidate } from "../check/aot/class-shape.ts";
import type { PathInPlace } from "../fold/inputs.ts";
import {
  type AliasId,
  BinOp,
  CLASS_ID_NONE,
  type CallId,
  type CaseId,
  type ClassId,
  type DecoratorOwner,
  DecoratorOwnerKind,
  EXPR_ID_NONE,
  type EnumId,
  type EnumMemberId,
  type ExportSpecId,
  type ExprId,
  ExprKindTag,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_EXPORT,
  FLAGS_STATIC,
  FileKind,
  type FixedMap,
  FixedMapKind,
  type Flags,
  type FnId,
  FnKind,
  type IdList,
  type ImportEqualsId,
  type ImportId,
  type ImportSpecId,
  type InterfaceId,
  type MappedId,
  type Member,
  type MemberId,
  MemberKind,
  type ModuleId,
  ModuleNameKind,
  NameKind,
  Narrow,
  OfExprId,
  OfTypeNodeId,
  PAT_TAG_COUNT,
  type ParamId,
  type PatElemId,
  type PatId,
  PatKindTag,
  type PatProp,
  type PatPropId,
  type PropId,
  PropKeyKind,
  PropKind,
  STMT_TAG_COUNT,
  type Span,
  type StmtId,
  StmtKindTag,
  TYPE_TAG_COUNT,
  type TypeNodeId,
  type TypeParamId,
  UnOp,
  type VarDeclId,
  VarKind,
  aliasIdCmp,
  arenaFewFromIterIn,
  arenaFewMapGet,
  arenaFewMapSortedIn,
  classIdCmp,
  enumIdCmp,
  enumMemberIdCmp,
  exportSpecIdCmp,
  exprIdCmp,
  exprIdIsNone,
  exprIdIsSome,
  fewToArena,
  fileInIdAt,
  fileInNamePos,
  fileInTemplateTexts,
  fixedDefault,
  fnIdCmp,
  importEqualsIdCmp,
  importIdCmp,
  importSpecIdCmp,
  interfaceIdCmp,
  isBigintLiteralAt,
  isParenthesized,
  isPrivateNameAt,
  isStringLiteralLike,
  isStringOrNumericLiteralLike,
  memberIdCmp,
  moduleIdCmp,
  paramIdCmp,
  patIdCmp,
  propIdCmp,
  stmtIdCmp,
  stmtIdIsSome,
  stmtIdSome,
  typeNodeIdCmp,
  typeNodeIdIsSome,
  typeParamIdCmp,
  vecIdAt,
} from "../hir.ts";
import { fileInCheckedKind, fileInTypeAssertionOperand } from "../hir/expr-flags.ts";
import { fileInHasTypescriptSemantics, fileInRuntimeMemberKind, hasRuntimeMember } from "../hir/runtime-syntax.ts";
import type { FileInInArena, Node, NodeData } from "../node.ts";

export function bindDeclEqPartialEq(self: Decl, other: Decl): boolean {
  return equalsDecl(self, other);
}

export function equalsDecl(decl: Decl, decl2: Decl): boolean {
  switch (decl.kind) {
    case DeclKind.Var:
      return decl2.kind === DeclKind.Var && decl.value === decl2.value;
    case DeclKind.Param:
      return decl2.kind === DeclKind.Param && decl.value === decl2.value;
    case DeclKind.Fn:
      return decl2.kind === DeclKind.Fn && decl.value === decl2.value;
    case DeclKind.Class:
      return decl2.kind === DeclKind.Class && decl.value === decl2.value;
    case DeclKind.Interface:
      return decl2.kind === DeclKind.Interface && decl.value === decl2.value;
    case DeclKind.Alias:
      return decl2.kind === DeclKind.Alias && decl.value === decl2.value;
    case DeclKind.Enum:
      return decl2.kind === DeclKind.Enum && decl.value === decl2.value;
    case DeclKind.EnumMember:
      return decl2.kind === DeclKind.EnumMember && decl.value === decl2.value;
    case DeclKind.Module:
      return decl2.kind === DeclKind.Module && decl.value === decl2.value;
    case DeclKind.TypeParam:
      return decl2.kind === DeclKind.TypeParam && decl.value === decl2.value;
    case DeclKind.ImportDefault:
      return decl2.kind === DeclKind.ImportDefault && decl.value === decl2.value;
    case DeclKind.ImportNamespace:
      return decl2.kind === DeclKind.ImportNamespace && decl.value === decl2.value;
    case DeclKind.ImportSpec:
      return decl2.kind === DeclKind.ImportSpec && decl.value === decl2.value;
    case DeclKind.ImportEquals:
      return decl2.kind === DeclKind.ImportEquals && decl.value === decl2.value;
    case DeclKind.ExportSpec:
      return decl2.kind === DeclKind.ExportSpec && decl.value === decl2.value;
    case DeclKind.ExportStarAs:
      return decl2.kind === DeclKind.ExportStarAs && decl.value === decl2.value;
    case DeclKind.ExportExpr:
      return decl2.kind === DeclKind.ExportExpr && decl.value === decl2.value;
    case DeclKind.UmdGlobal:
      return decl2.kind === DeclKind.UmdGlobal && decl.value === decl2.value;
    case DeclKind.File:
      return decl2.kind === DeclKind.File;
    case DeclKind.Require:
      return decl2.kind === DeclKind.Require && decl.value === decl2.value;
    case DeclKind.ModuleExports:
      return decl2.kind === DeclKind.ModuleExports && decl.value === decl2.value;
    case DeclKind.ExportsProperty:
      return decl2.kind === DeclKind.ExportsProperty && decl.value === decl2.value;
    case DeclKind.Expando:
      return decl2.kind === DeclKind.Expando && decl.value === decl2.value;
    case DeclKind.ObjectLiteral:
      return decl2.kind === DeclKind.ObjectLiteral && decl.value === decl2.value;
    case DeclKind.CommonJsVariable:
      return decl2.kind === DeclKind.CommonJsVariable;
    case DeclKind.Member:
      return decl2.kind === DeclKind.Member && decl.value === decl2.value;
    case DeclKind.ParameterProperty:
      return decl2.kind === DeclKind.ParameterProperty && decl.value === decl2.value;
    case DeclKind.ThisProperty:
      return decl2.kind === DeclKind.ThisProperty && decl.value === decl2.value;
    case DeclKind.Property:
      return decl2.kind === DeclKind.Property && decl.value === decl2.value;
    case DeclKind.TypeLiteral:
      return decl2.kind === DeclKind.TypeLiteral && decl.value === decl2.value;
  }
}

export function equalsParent(parent: Parent, parent2: Parent): boolean {
  switch (parent.kind) {
    case ParentKind.None:
      return parent2.kind === ParentKind.None;
    case ParentKind.File:
      return parent2.kind === ParentKind.File;
    case ParentKind.Expr:
      return parent2.kind === ParentKind.Expr && parent.value === parent2.value;
    case ParentKind.Stmt:
      return parent2.kind === ParentKind.Stmt && parent.value === parent2.value;
    case ParentKind.VarInit:
      return parent2.kind === ParentKind.VarInit && parent.value === parent2.value;
    case ParentKind.ParamDefault:
      return parent2.kind === ParentKind.ParamDefault && parent.value === parent2.value;
    case ParentKind.PatPropDefault:
      return parent2.kind === ParentKind.PatPropDefault && parent.value === parent2.value;
    case ParentKind.PatElemDefault:
      return parent2.kind === ParentKind.PatElemDefault && parent.value === parent2.value;
    case ParentKind.Prop:
      return parent2.kind === ParentKind.Prop && parent.value === parent2.value;
    case ParentKind.PropKey:
      return parent2.kind === ParentKind.PropKey && parent.value === parent2.value;
    case ParentKind.PatKey:
      return parent2.kind === ParentKind.PatKey && parent.value === parent2.value;
    case ParentKind.MemberKey:
      return parent2.kind === ParentKind.MemberKey && parent.value === parent2.value;
    case ParentKind.MethodKey:
      return parent2.kind === ParentKind.MethodKey && parent.value === parent2.value;
    case ParentKind.MemberInit:
      return parent2.kind === ParentKind.MemberInit && parent.value === parent2.value;
    case ParentKind.FnBody:
      return parent2.kind === ParentKind.FnBody && parent.value === parent2.value;
    case ParentKind.EnumInit:
      return parent2.kind === ParentKind.EnumInit && parent.value === parent2.value;
    case ParentKind.Case:
      return parent2.kind === ParentKind.Case && parent.value === parent2.value;
    case ParentKind.ClassExtends:
      return parent2.kind === ParentKind.ClassExtends && parent.value === parent2.value;
    case ParentKind.ClassDecorator:
      return parent2.kind === ParentKind.ClassDecorator && parent.value === parent2.value;
    case ParentKind.MemberDecorator:
      return parent2.kind === ParentKind.MemberDecorator && parent.value === parent2.value;
    case ParentKind.ParamDecorator:
      return parent2.kind === ParentKind.ParamDecorator && parent.value === parent2.value;
    case ParentKind.Module:
      return parent2.kind === ParentKind.Module && parent.value === parent2.value;
  }
}

export function equalsClassOwner(classOwner: ClassOwner, classOwner2: ClassOwner): boolean {
  switch (classOwner.kind) {
    case ClassOwnerKind.Expr:
      return classOwner2.kind === ClassOwnerKind.Expr && classOwner.value === classOwner2.value;
    case ClassOwnerKind.Stmt:
      return classOwner2.kind === ClassOwnerKind.Stmt && classOwner.value === classOwner2.value;
  }
}

export function equalsMemberOwner(memberOwner: MemberOwner, memberOwner2: MemberOwner): boolean {
  switch (memberOwner.kind) {
    case MemberOwnerKind.None:
      return memberOwner2.kind === MemberOwnerKind.None;
    case MemberOwnerKind.Class:
      return memberOwner2.kind === MemberOwnerKind.Class && memberOwner.value === memberOwner2.value;
    case MemberOwnerKind.Interface:
      return memberOwner2.kind === MemberOwnerKind.Interface && memberOwner.value === memberOwner2.value;
    case MemberOwnerKind.TypeLiteral:
      return memberOwner2.kind === MemberOwnerKind.TypeLiteral && memberOwner.value === memberOwner2.value;
  }
}

export function equalsPatParent(patParent: PatParent, patParent2: PatParent): boolean {
  switch (patParent.kind) {
    case PatParentKind.None:
      return patParent2.kind === PatParentKind.None;
    case PatParentKind.Var:
      return patParent2.kind === PatParentKind.Var && patParent.value === patParent2.value;
    case PatParentKind.Param:
      return patParent2.kind === PatParentKind.Param && patParent.value === patParent2.value;
    case PatParentKind.Prop:
      return patParent2.kind === PatParentKind.Prop && patParent.first === patParent2.first && patParent.second === patParent2.second;
    case PatParentKind.Elem:
      return patParent2.kind === PatParentKind.Elem && patParent.first === patParent2.first && patParent.second === patParent2.second;
  }
}

export function equalsScopeKind(scopeKind: ScopeKind, scopeKind2: ScopeKind): boolean {
  switch (scopeKind.kind) {
    case ScopeKindTag.File:
      return scopeKind2.kind === ScopeKindTag.File;
    case ScopeKindTag.Module:
      return scopeKind2.kind === ScopeKindTag.Module && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.Fn:
      return scopeKind2.kind === ScopeKindTag.Fn && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.Block:
      return scopeKind2.kind === ScopeKindTag.Block;
    case ScopeKindTag.Class:
      return scopeKind2.kind === ScopeKindTag.Class && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.Interface:
      return scopeKind2.kind === ScopeKindTag.Interface && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.TypeAlias:
      return scopeKind2.kind === ScopeKindTag.TypeAlias && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.TypeParams:
      return scopeKind2.kind === ScopeKindTag.TypeParams;
    case ScopeKindTag.Enum:
      return scopeKind2.kind === ScopeKindTag.Enum && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.TypeParamList:
      return scopeKind2.kind === ScopeKindTag.TypeParamList && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.Param:
      return scopeKind2.kind === ScopeKindTag.Param && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.ReturnType:
      return scopeKind2.kind === ScopeKindTag.ReturnType && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.Extends:
      return scopeKind2.kind === ScopeKindTag.Extends;
    case ScopeKindTag.InferConstraint:
      return scopeKind2.kind === ScopeKindTag.InferConstraint;
    case ScopeKindTag.StaticMember:
      return scopeKind2.kind === ScopeKindTag.StaticMember;
    case ScopeKindTag.ComputedName:
      return scopeKind2.kind === ScopeKindTag.ComputedName;
    case ScopeKindTag.BaseExpression:
      return scopeKind2.kind === ScopeKindTag.BaseExpression;
    case ScopeKindTag.FunctionName:
      return scopeKind2.kind === ScopeKindTag.FunctionName && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.PropertyDeclaration:
      return (
        scopeKind2.kind === ScopeKindTag.PropertyDeclaration &&
        scopeKind.first === scopeKind2.first &&
        scopeKind.second === scopeKind2.second
      );
    case ScopeKindTag.PropertyType:
      return (
        scopeKind2.kind === ScopeKindTag.PropertyType && scopeKind.first === scopeKind2.first && scopeKind.second === scopeKind2.second
      );
    case ScopeKindTag.With:
      return scopeKind2.kind === ScopeKindTag.With && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.FieldInitializer:
      return scopeKind2.kind === ScopeKindTag.FieldInitializer && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.ClassDecorators:
      return scopeKind2.kind === ScopeKindTag.ClassDecorators && scopeKind.value === scopeKind2.value;
    case ScopeKindTag.ImplicitBlock:
      return scopeKind2.kind === ScopeKindTag.ImplicitBlock && scopeKind.value === scopeKind2.value;
  }
}

export function getValueOfDecl(decl: Decl): u32 {
  switch (decl.kind) {
    case DeclKind.Var:
    case DeclKind.Param:
    case DeclKind.Fn:
    case DeclKind.Class:
    case DeclKind.Interface:
    case DeclKind.Alias:
    case DeclKind.Enum:
    case DeclKind.EnumMember:
    case DeclKind.Module:
    case DeclKind.TypeParam:
    case DeclKind.ImportDefault:
    case DeclKind.ImportNamespace:
    case DeclKind.ImportSpec:
    case DeclKind.ImportEquals:
    case DeclKind.ExportSpec:
    case DeclKind.ExportStarAs:
    case DeclKind.ExportExpr:
    case DeclKind.UmdGlobal:
    case DeclKind.Require:
    case DeclKind.ModuleExports:
    case DeclKind.ExportsProperty:
    case DeclKind.Expando:
    case DeclKind.ObjectLiteral:
    case DeclKind.Member:
    case DeclKind.ParameterProperty:
    case DeclKind.ThisProperty:
    case DeclKind.Property:
    case DeclKind.TypeLiteral:
      return decl.value;
    default:
      unreachable();
  }
}

export function getValueOfParent(parent: Parent): u32 {
  switch (parent.kind) {
    case ParentKind.Expr:
    case ParentKind.Stmt:
    case ParentKind.VarInit:
    case ParentKind.ParamDefault:
    case ParentKind.PatPropDefault:
    case ParentKind.PatElemDefault:
    case ParentKind.Prop:
    case ParentKind.PropKey:
    case ParentKind.PatKey:
    case ParentKind.MemberKey:
    case ParentKind.MethodKey:
    case ParentKind.MemberInit:
    case ParentKind.FnBody:
    case ParentKind.EnumInit:
    case ParentKind.Case:
    case ParentKind.ClassExtends:
    case ParentKind.ClassDecorator:
    case ParentKind.MemberDecorator:
    case ParentKind.ParamDecorator:
    case ParentKind.Module:
      return parent.value;
    default:
      unreachable();
  }
}

export function getValueOfClassOwner(classOwner: ClassOwner): u32 {
  switch (classOwner.kind) {
    case ClassOwnerKind.Expr:
    case ClassOwnerKind.Stmt:
      return classOwner.value;
  }
}

export function getValueOfFnOwner(fnOwner: FnOwner): u32 {
  switch (fnOwner.kind) {
    case FnOwnerKind.Expr:
    case FnOwnerKind.Stmt:
    case FnOwnerKind.Member:
    case FnOwnerKind.Type:
      return fnOwner.value;
    default:
      unreachable();
  }
}

export function withLenOfFlow(flow: Flow, value: u32): Flow {
  switch (flow.kind) {
    case FlowKind.Label:
      return { kind: FlowKind.Label, start: flow.start, len: value };
    case FlowKind.Loop:
      return { kind: FlowKind.Loop, start: flow.start, len: value };
    default:
      unreachable();
  }
}

export function withStartOfFlow(flow: Flow, value: u32): Flow {
  switch (flow.kind) {
    case FlowKind.Label:
      return { kind: FlowKind.Label, start: value, len: flow.len };
    case FlowKind.Loop:
      return { kind: FlowKind.Loop, start: value, len: flow.len };
    default:
      unreachable();
  }
}

/** `ast.SymbolFlags` */
export type SymFlags = u32;

export function scopeIdCmp(self: ScopeId, other: ScopeId): int {
  return orderOf(self, other);
}

export function flowIdCmp(self: FlowId, other: FlowId): int {
  return orderOf(self, other);
}

export function flowIdHash(self: FlowId, state: Pinned<FxHasher>): void {
  state.writeU32(self);
}

export function symbolIdCmp(self: SymbolId, other: SymbolId): int {
  return orderOf(self, other);
}

export function symbolIdHash2<U extends { writeU32(i: u32): void }>(self: SymbolId, state: U): void {
  state.writeU32(self);
}

export type ScopeId = u32;

export type FlowId = u32;

export type SymbolId = u32;

export type TableId = u32;

export const SCOPE_ID_NONE: ScopeId = 0xffffffff;

export const FLOW_ID_NONE: FlowId = 0xffffffff;

export const SYMBOL_ID_NONE: SymbolId = 0xffffffff;

export const TABLE_ID_NONE: TableId = 0xffffffff;

export function scopeIdIsNone(self: ScopeId): boolean {
  return self === 0xffffffff;
}

export function flowIdIsNone(self: FlowId): boolean {
  return self === 0xffffffff;
}

export function symbolIdIsNone(self: SymbolId): boolean {
  return self === 0xffffffff;
}

export function tableIdIsNone(self: TableId): boolean {
  return self === 0xffffffff;
}

export function scopeIdIsSome(self: ScopeId): boolean {
  return self !== 0xffffffff;
}

export function flowIdIsSome(self: FlowId): boolean {
  return self !== 0xffffffff;
}

export function symbolIdIsSome(self: SymbolId): boolean {
  return self !== 0xffffffff;
}

export function tableIdIsSome(self: TableId): boolean {
  return self !== 0xffffffff;
}

export function scopeIdSome(self: ScopeId): ScopeId | null {
  "use inline";
  if (scopeIdIsNone(self)) return null;
  return self;
}

export function symbolIdSome(self: SymbolId): SymbolId | null {
  "use inline";
  if (symbolIdIsNone(self)) return null;
  return self;
}

export function flowIdDefault(): FlowId {
  return FLOW_ID_NONE;
}

export function symbolIdDefault(): SymbolId {
  return SYMBOL_ID_NONE;
}

export function scopeIdFrom(v: u32): ScopeId {
  return v;
}

export function declCmp(self: Decl, other: Decl): int {
  switch (self.kind) {
    case DeclKind.Var:
      if (other.kind === DeclKind.Var) {
        const self0 = self.value;
        const arg10 = other.value;
        return patIdCmp(self0, arg10);
      }
      break;
    case DeclKind.Param:
      if (other.kind === DeclKind.Param) {
        const self0 = self.value;
        const arg10 = other.value;
        return patIdCmp(self0, arg10);
      }
      break;
    case DeclKind.Fn:
      if (other.kind === DeclKind.Fn) {
        const self0 = self.value;
        const arg10 = other.value;
        return fnIdCmp(self0, arg10);
      }
      break;
    case DeclKind.Class:
      if (other.kind === DeclKind.Class) {
        const self0 = self.value;
        const arg10 = other.value;
        return classIdCmp(self0, arg10);
      }
      break;
    case DeclKind.Interface:
      if (other.kind === DeclKind.Interface) {
        const self0 = self.value;
        const arg10 = other.value;
        return interfaceIdCmp(self0, arg10);
      }
      break;
    case DeclKind.Alias:
      if (other.kind === DeclKind.Alias) {
        const self0 = self.value;
        const arg10 = other.value;
        return aliasIdCmp(self0, arg10);
      }
      break;
    case DeclKind.Enum:
      if (other.kind === DeclKind.Enum) {
        const self0 = self.value;
        const arg10 = other.value;
        return enumIdCmp(self0, arg10);
      }
      break;
    case DeclKind.EnumMember:
      if (other.kind === DeclKind.EnumMember) {
        const self0 = self.value;
        const arg10 = other.value;
        return enumMemberIdCmp(self0, arg10);
      }
      break;
    case DeclKind.Module:
      if (other.kind === DeclKind.Module) {
        const self0 = self.value;
        const arg10 = other.value;
        return moduleIdCmp(self0, arg10);
      }
      break;
    case DeclKind.TypeParam:
      if (other.kind === DeclKind.TypeParam) {
        const self0 = self.value;
        const arg10 = other.value;
        return typeParamIdCmp(self0, arg10);
      }
      break;
    case DeclKind.ImportDefault:
      if (other.kind === DeclKind.ImportDefault) {
        const self0 = self.value;
        const arg10 = other.value;
        return importIdCmp(self0, arg10);
      }
      break;
    case DeclKind.ImportNamespace:
      if (other.kind === DeclKind.ImportNamespace) {
        const self0 = self.value;
        const arg10 = other.value;
        return importIdCmp(self0, arg10);
      }
      break;
    case DeclKind.ImportSpec:
      if (other.kind === DeclKind.ImportSpec) {
        const self0 = self.value;
        const arg10 = other.value;
        return importSpecIdCmp(self0, arg10);
      }
      break;
    case DeclKind.ImportEquals:
      if (other.kind === DeclKind.ImportEquals) {
        const self0 = self.value;
        const arg10 = other.value;
        return importEqualsIdCmp(self0, arg10);
      }
      break;
    case DeclKind.ExportSpec:
      if (other.kind === DeclKind.ExportSpec) {
        const self0 = self.value;
        const arg10 = other.value;
        return exportSpecIdCmp(self0, arg10);
      }
      break;
    case DeclKind.ExportStarAs:
      if (other.kind === DeclKind.ExportStarAs) {
        const self0 = self.value;
        const arg10 = other.value;
        return stmtIdCmp(self0, arg10);
      }
      break;
    case DeclKind.ExportExpr:
      if (other.kind === DeclKind.ExportExpr) {
        const self0 = self.value;
        const arg10 = other.value;
        return stmtIdCmp(self0, arg10);
      }
      break;
    case DeclKind.UmdGlobal:
      if (other.kind === DeclKind.UmdGlobal) {
        const self0 = self.value;
        const arg10 = other.value;
        return stmtIdCmp(self0, arg10);
      }
      break;
    case DeclKind.Require:
      if (other.kind === DeclKind.Require) {
        const self0 = self.value;
        const arg10 = other.value;
        return patIdCmp(self0, arg10);
      }
      break;
    case DeclKind.ModuleExports:
      if (other.kind === DeclKind.ModuleExports) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case DeclKind.ExportsProperty:
      if (other.kind === DeclKind.ExportsProperty) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case DeclKind.Expando:
      if (other.kind === DeclKind.Expando) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case DeclKind.ObjectLiteral:
      if (other.kind === DeclKind.ObjectLiteral) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case DeclKind.Member:
      if (other.kind === DeclKind.Member) {
        const self0 = self.value;
        const arg10 = other.value;
        return memberIdCmp(self0, arg10);
      }
      break;
    case DeclKind.ParameterProperty:
      if (other.kind === DeclKind.ParameterProperty) {
        const self0 = self.value;
        const arg10 = other.value;
        return paramIdCmp(self0, arg10);
      }
      break;
    case DeclKind.ThisProperty:
      if (other.kind === DeclKind.ThisProperty) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case DeclKind.Property:
      if (other.kind === DeclKind.Property) {
        const self0 = self.value;
        const arg10 = other.value;
        return propIdCmp(self0, arg10);
      }
      break;
    case DeclKind.TypeLiteral:
      if (other.kind === DeclKind.TypeLiteral) {
        const self0 = self.value;
        const arg10 = other.value;
        return typeNodeIdCmp(self0, arg10);
      }
      break;
  }
  return orderOf(self.kind, other.kind);
}

export function declHash_126(self: Decl, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case DeclKind.Var: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.Param: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.Fn: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.Class: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.Interface: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.Alias: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.Enum: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.EnumMember: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.Module: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.TypeParam: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.ImportDefault: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.ImportNamespace: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.ImportSpec: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.ImportEquals: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.ExportSpec: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.ExportStarAs: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.ExportExpr: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.UmdGlobal: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.Require: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.ModuleExports: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.ExportsProperty: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.Expando: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.ObjectLiteral: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.Member: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.ParameterProperty: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.ThisProperty: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.Property: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclKind.TypeLiteral: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    default:
      return;
  }
}

export const enum DeclKind {
  /** An identifier bound by `var`, `let`, `const`, `using`, `catch`, or a loop. */
  Var,
  /** An identifier bound by a parameter. */
  Param,
  Fn,
  Class,
  Interface,
  Alias,
  Enum,
  EnumMember,
  Module,
  TypeParam,
  ImportDefault,
  ImportNamespace,
  ImportSpec,
  ImportEquals,
  ExportSpec,
  /** `export * as ns from` */
  ExportStarAs,
  /** `export default e`, `export = e` */
  ExportExpr,
  /** `export as namespace N`: the module itself, under a global name. */
  UmdGlobal,
  /** The file itself, as a module. */
  File,
  /**
   * The name in `const a = require("m")`, `const { a } = require("m")` or
   * `const [a] = require("m")` in JavaScript.
   */
  Require,
  /** The assignment `module.exports = e` in JavaScript. */
  ModuleExports,
  /**
   * The assignment `exports.a = e` or `module.exports.a = e` in JavaScript, or the call
   * `Object.defineProperty(exports, "a", descriptor)`.
   */
  ExportsProperty,
  /**
   * The assignment `f.a = e`, `f["a"] = e` or `f[key] = e`, where `getInitializerSymbol` finds a
   * symbol for `f`. `f` may have the form `a.f`. In JavaScript, also the call
   * `Object.defineProperty(f, "a", descriptor)`.
   */
  Expando,
  /** `{}`, for the symbol that such assignments add to in JavaScript. */
  ObjectLiteral,
  /** `module` and `exports` in a CommonJS module. */
  CommonJsVariable,
  /** A class, interface or type literal member. */
  Member,
  /** `IsParameterPropertyDeclaration`: the property. */
  ParameterProperty,
  /**
   * The assignment `this.name = value` in a class member, or in an object literal's method or
   * accessor, in JavaScript.
   */
  ThisProperty,
  /** An object literal member or a JSX attribute. */
  Property,
  TypeLiteral,
}
export type Decl =
  | { readonly kind: DeclKind.Var; readonly value: PatId }
  | { readonly kind: DeclKind.Param; readonly value: PatId }
  | { readonly kind: DeclKind.Fn; readonly value: FnId }
  | { readonly kind: DeclKind.Class; readonly value: ClassId }
  | { readonly kind: DeclKind.Interface; readonly value: InterfaceId }
  | { readonly kind: DeclKind.Alias; readonly value: AliasId }
  | { readonly kind: DeclKind.Enum; readonly value: EnumId }
  | { readonly kind: DeclKind.EnumMember; readonly value: EnumMemberId }
  | { readonly kind: DeclKind.Module; readonly value: ModuleId }
  | { readonly kind: DeclKind.TypeParam; readonly value: TypeParamId }
  | { readonly kind: DeclKind.ImportDefault; readonly value: ImportId }
  | { readonly kind: DeclKind.ImportNamespace; readonly value: ImportId }
  | { readonly kind: DeclKind.ImportSpec; readonly value: ImportSpecId }
  | { readonly kind: DeclKind.ImportEquals; readonly value: ImportEqualsId }
  | { readonly kind: DeclKind.ExportSpec; readonly value: ExportSpecId }
  | { readonly kind: DeclKind.ExportStarAs; readonly value: StmtId }
  | { readonly kind: DeclKind.ExportExpr; readonly value: StmtId }
  | { readonly kind: DeclKind.UmdGlobal; readonly value: StmtId }
  | { readonly kind: DeclKind.File }
  | { readonly kind: DeclKind.Require; readonly value: PatId }
  | { readonly kind: DeclKind.ModuleExports; readonly value: ExprId }
  | { readonly kind: DeclKind.ExportsProperty; readonly value: ExprId }
  | { readonly kind: DeclKind.Expando; readonly value: ExprId }
  | { readonly kind: DeclKind.ObjectLiteral; readonly value: ExprId }
  | { readonly kind: DeclKind.CommonJsVariable }
  | { readonly kind: DeclKind.Member; readonly value: MemberId }
  | { readonly kind: DeclKind.ParameterProperty; readonly value: ParamId }
  | { readonly kind: DeclKind.ThisProperty; readonly value: ExprId }
  | { readonly kind: DeclKind.Property; readonly value: PropId }
  | { readonly kind: DeclKind.TypeLiteral; readonly value: TypeNodeId };

/** `node.Members()` of a class or an interface, or `null` if it's neither. */
export function declMembersOfClassOrInterface(self: Decl, hir: Pinned<FileInInArena>): Span<MemberId> | null {
  "use inline";
  if (self.kind === DeclKind.Class) {
    const c = self.value;
    return hir.classes[c].members;
  }
  if (self.kind === DeclKind.Interface) {
    const i = self.value;
    return hir.interfaces[i].members;
  }
  return null;
}

/** `node.TypeParameters()` of a class or an interface, or `null` if it's neither. */
export function declTypeParamsOfClassOrInterface(self: Decl, hir: Pinned<FileInInArena>): Span<TypeParamId> | null {
  "use inline";
  if (self.kind === DeclKind.Class) {
    const c = self.value;
    return hir.classes[c].typeParams;
  }
  if (self.kind === DeclKind.Interface) {
    const i = self.value;
    return hir.interfaces[i].typeParams;
  }
  return null;
}

/** The position of a class's or an interface's name, or `null` if it's neither. */
export function declNamePosOfClassOrInterface(self: Decl, hir: Pinned<FileInInArena>): u32 | null {
  "use inline";
  if (self.kind === DeclKind.Class) {
    const c = self.value;
    return hir.classes[c].namePos;
  }
  if (self.kind === DeclKind.Interface) {
    const i = self.value;
    return hir.interfaces[i].namePos;
  }
  return null;
}

/** `JSDeclarationKind`, without `JSDeclarationKindProperty`: what an assignment or a call declares in a JavaScript file. */
export const enum JsDeclarationKindTag {
  None,
  /** `module.exports = e`, except `module.exports = exports` */
  ModuleExports,
  /**
   * `exports.name = e`, `module.exports.name = e`. The name is `NONE` for a numeric key, whose
   * text requires an interner.
   */
  ExportsProperty,
  /** `this.name = e` */
  ThisProperty,
  /** `Object.defineProperty(a, "name", descriptor)` */
  ObjectDefinePropertyValue,
  /** `Object.defineProperty(exports, "name", descriptor)`, `Object.defineProperty(module.exports, "name", descriptor)` */
  ObjectDefinePropertyExports,
}
export type JsDeclarationKind =
  | { readonly kind: JsDeclarationKindTag.None }
  | { readonly kind: JsDeclarationKindTag.ModuleExports }
  | { readonly kind: JsDeclarationKindTag.ExportsProperty; readonly value: SemaAtom }
  | { readonly kind: JsDeclarationKindTag.ThisProperty }
  | { readonly kind: JsDeclarationKindTag.ObjectDefinePropertyValue }
  | { readonly kind: JsDeclarationKindTag.ObjectDefinePropertyExports };

/**
 * The text of a string literal or of a template without substitutions, parenthesized or not.
 * `NONE` for anything else, including a numeric literal, whose text requires an interner.
 */
export function stringLiteralText(hir: Pinned<FileInInArena>, e: ExprId): SemaAtom {
  const kind = hir.exprs[e].kind;
  if (kind.kind === ExprKindTag.String) return kind.value;
  if (kind.kind === ExprKindTag.Template) {
    const exprs = kind.exprs;
    if (exprs.isEmpty()) return fileInIdAt(hir, fileInTemplateTexts(hir, exprs), 0);
  }
  return ATOM_NONE;
}

/** `IsExportsIdentifier` */
function isExportsIdentifier(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  "use inline";
  const kind = hir.exprs[e].kind;
  return kind.kind === ExprKindTag.Ident && kind.value === exports && !isParenthesized(hir, e);
}

/** `IsModuleExportsAccessExpression` */
export function isModuleExports(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  "use inline";
  return !isParenthesized(hir, e) && isModuleExportsInsideParentheses(hir, e);
}

/** Same, but ignores the parentheses around `e`. */
export function isModuleExportsInsideParentheses(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  const kind = fileInCheckedKind(hir, e);
  let obj: u32;
  let name: u32;
  if (kind.kind === ExprKindTag.Dot) {
    const { obj: obj2, name: name2 } = kind;
    obj = obj2;
    name = name2;
  } else if (kind.kind === ExprKindTag.Index) {
    const { obj: obj2, index } = kind;
    obj = obj2;
    name = stringLiteralText(hir, index);
  } else {
    return false;
  }
  return (
    name === exports &&
    holdsFor(hir.exprs[obj].kind, kind => kind.kind === ExprKindTag.Ident && kind.value === module) &&
    !isParenthesized(hir, obj)
  );
}

/** `GetAssignmentDeclarationKind`, for the kinds that only JavaScript has. */
export function assignmentDeclarationKind(hir: Pinned<FileInInArena>, e: ExprId): JsDeclarationKind {
  if (!hir.isJs) return { kind: JsDeclarationKindTag.None };
  const kind = hir.exprs[e].kind;
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255 && !isParenthesized(hir, kind.target))) {
    if (kind.kind === ExprKindTag.Call) {
      const propertyCall = definePropertyCall(hir, e);
      if (propertyCall !== null) {
        const object = propertyCall[0];
        if (isExportsIdentifier(hir, object) || isModuleExports(hir, object)) {
          return { kind: JsDeclarationKindTag.ObjectDefinePropertyExports };
        }
      }
      if (propertyCall !== null) return { kind: JsDeclarationKindTag.ObjectDefinePropertyValue };
      return { kind: JsDeclarationKindTag.None };
    }
    return { kind: JsDeclarationKindTag.None };
  }
  const { target: target2, value } = kind;
  if (isModuleExports(hir, target2) && !isExportsIdentifier(hir, value)) return { kind: JsDeclarationKindTag.ModuleExports };
  // `GetElementOrPropertyAccessName`
  let obj: u32;
  const exprKind = fileInCheckedKind(hir, target2);
  let name: u32 | null;
  if (exprKind.kind === ExprKindTag.Dot) {
    const { obj: obj2, name: name2 } = exprKind;
    obj = obj2;
    name = !isPrivateNameAt(hir, fileInNamePos(hir, target2)) ? name2 : null;
  } else if (exprKind.kind === ExprKindTag.Index) {
    const { obj: obj2, index } = exprKind;
    if (hir.exprs[index].kind.kind === ExprKindTag.Number) {
      obj = obj2;
      name = ATOM_NONE;
    } else {
      const atomAtom = stringLiteralText(hir, index);
      obj = obj2;
      name = atomIsSome(atomAtom) ? atomAtom : null;
    }
  } else {
    return { kind: JsDeclarationKindTag.None };
  }
  if (name !== null && (isModuleExports(hir, obj) || isExportsIdentifier(hir, obj))) {
    return { kind: JsDeclarationKindTag.ExportsProperty, value: name };
  }
  if (hir.exprs[obj].kind.kind === ExprKindTag.This && !isParenthesized(hir, obj)) return { kind: JsDeclarationKindTag.ThisProperty };
  return { kind: JsDeclarationKindTag.None };
}

/** `IsBindableStaticNameExpression` with `excludeThisKeyword`: `a`, `a.b`, `a["b"]`, `a[0]`. */
function isBindableStaticName(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  if (!!isParenthesized(hir, e)) return false;
  const kind = fileInCheckedKind(hir, e);
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return true;
    case ExprKindTag.Dot: {
      const obj = kind.obj;
      return !isPrivateNameAt(hir, fileInNamePos(hir, e)) && isBindableStaticName(hir, obj);
    }
    case ExprKindTag.Index: {
      const obj = kind.obj;
      return isStringOrNumericLiteralLike(hir, kind.index) && isBindableStaticName(hir, obj);
    }
    default:
      return false;
  }
}

/**
 * `IsBindableObjectDefinePropertyCall`: returns the object and the key of
 * `Object.defineProperty(object, key, descriptor)`. The key is a string, a template without
 * substitutions or a number. Optional chaining doesn't matter.
 */
export function definePropertyCall(hir: Pinned<FileInInArena>, e: ExprId): [ExprId, ExprId] | null {
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const c = kind.value;
  const call = hir.calls[c];
  if (call.args.len !== 3 || isParenthesized(hir, call.callee)) return null;
  const exprKind = fileInCheckedKind(hir, call.callee);
  if (!(exprKind.kind === ExprKindTag.Dot && exprKind.name === KNOWN_defineProperty)) return null;
  const obj = exprKind.obj;
  const object = fileInIdAt(hir, call.args, 0);
  const key = fileInIdAt(hir, call.args, 1);
  const kind2 = hir.exprs[obj].kind;
  return kind2.kind === ExprKindTag.Ident &&
    kind2.value === KNOWN_Object &&
    !isParenthesized(hir, obj) &&
    isStringOrNumericLiteralLike(hir, key) &&
    isBindableStaticName(hir, object)
    ? [object, key]
    : null;
}

/**
 * The first `require(..)`, `module.exports = ..` or `exports.a = ..` of a file, which makes one that neither imports nor
 * exports a CommonJS module.
 */
export function findCommonjsIndicator(hir: Pinned<FileInInArena>): ExprId | null {
  const end = hir.exprs.length;
  let found: u32 | null = null;
  for (let item = 0; item < end; item++) {
    const kind = hir.exprs[item].kind;
    if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.Assign) {
      let argument = requireArgument(hir, item) !== null;
      if (!argument) {
        const declarationKind = assignmentDeclarationKind(hir, item);
        argument =
          declarationKind.kind === JsDeclarationKindTag.ModuleExports ||
          declarationKind.kind === JsDeclarationKindTag.ExportsProperty ||
          declarationKind.kind === JsDeclarationKindTag.ObjectDefinePropertyExports;
      }
      if (argument) {
        found = item;
        break;
      }
    }
  }
  return found;
}

/** `IsRequireCall`: returns the argument if `e` is `require(x)`. */
export function requireArgument(hir: Pinned<FileInInArena>, e: ExprId): ExprId | null {
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const c = kind.value;
  const call = hir.calls[c];
  const kind2 = hir.exprs[call.callee].kind;
  return kind2.kind === ExprKindTag.Ident && kind2.value === require && !isParenthesized(hir, call.callee) && call.args.len === 1
    ? fileInIdAt(hir, call.args, 0)
    : null;
}

/**
 * Same with `requireStringLiteralLikeArgument`: returns the argument of `require("m")` and its
 * text.
 */
export function requireCallArgument(hir: Pinned<FileInInArena>, e: ExprId): [ExprId, SemaAtom] | null {
  "use inline";
  const argument = requireArgument(hir, e);
  if (argument === null) return null;
  return isStringLiteralLike(hir, argument) ? [argument, stringLiteralText(hir, argument)] : null;
}

/** Returns only the text. */
export function requiredSpecifier(hir: Pinned<FileInInArena>, e: ExprId): SemaAtom | null {
  const callArgument = requireCallArgument(hir, e);
  if (callArgument === null) return null;
  return callArgument[1];
}

/** Read-only view of one symbol of a file. */
export class BindSymbol implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly flags: SymFlags,
    /** `Declarations`, in the order they are bound. */
    readonly decls: Lasting<Decl[]>,
    /**
     * `ValueDeclaration`, as an index into `Declarations`. For a symbol merged by `mergeSymbol`,
     * those are the declarations of all its parts. `u32::MAX` means none.
     */
    readonly valueDeclaration: u32,
    /**
     * `Parent`, as `declareSymbolEx` sets it: the module, namespace or enum whose exports declare
     * it, even if the declaration conflicts there. `NONE` for a local.
     */
    readonly parent: SymbolId,
    /** The exports of a module, namespace or enum, and the static side of a class. */
    readonly exports: TableId,
    readonly members: TableId,
    /** `ExportSymbol`, for the local symbol of an export of a module or a namespace. */
    readonly exportSymbol: SymbolId,
  ) {}
}

/** A symbol while the binder is still adding to it. */
export class GrowingSymbol implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly flags: SymFlags,
    readonly decls: GrowingDecls,
    readonly valueDeclaration: u32,
    readonly parent: SymbolId,
    readonly exports: TableId,
    readonly members: TableId,
    readonly exportSymbol: SymbolId,
  ) {}

  withFlags(value: SymFlags): GrowingSymbol {
    "use inline";
    return new GrowingSymbol(
      this.name,
      /* flags */ value,
      this.decls,
      this.valueDeclaration,
      this.parent,
      this.exports,
      this.members,
      this.exportSymbol,
    );
  }

  withExports(value: TableId): GrowingSymbol {
    "use inline";
    return new GrowingSymbol(
      this.name,
      this.flags,
      this.decls,
      this.valueDeclaration,
      this.parent,
      /* exports */ value,
      this.members,
      this.exportSymbol,
    );
  }

  withParent(value: SymbolId): GrowingSymbol {
    "use inline";
    return new GrowingSymbol(
      this.name,
      this.flags,
      this.decls,
      this.valueDeclaration,
      /* parent */ value,
      this.exports,
      this.members,
      this.exportSymbol,
    );
  }

  withDecls(value: GrowingDecls): GrowingSymbol {
    "use inline";
    return new GrowingSymbol(
      this.name,
      this.flags,
      /* decls */ value,
      this.valueDeclaration,
      this.parent,
      this.exports,
      this.members,
      this.exportSymbol,
    );
  }

  withExportSymbol(value: SymbolId): GrowingSymbol {
    "use inline";
    return new GrowingSymbol(
      this.name,
      this.flags,
      this.decls,
      this.valueDeclaration,
      this.parent,
      this.exports,
      this.members,
      /* exportSymbol */ value,
    );
  }

  withValueDeclaration(value: u32): GrowingSymbol {
    "use inline";
    return new GrowingSymbol(this.name, this.flags, this.decls, value, this.parent, this.exports, this.members, this.exportSymbol);
  }

  withMembers(value: TableId): GrowingSymbol {
    "use inline";
    return new GrowingSymbol(
      this.name,
      this.flags,
      this.decls,
      this.valueDeclaration,
      this.parent,
      this.exports,
      /* members */ value,
      this.exportSymbol,
    );
  }

  get(): BindSymbol {
    const { name: x, flags: x2, decls: x3 } = this;
    let decls: Lasting<Decl[]>;
    switch (x3.kind) {
      case GrowingDeclsKind.None:
        decls = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = x3.value;
        decls = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls = x3.value.all();
        break;
    }
    return new BindSymbol(
      /* name */ x,
      /* flags */ x2,
      decls,
      this.valueDeclaration,
      this.parent,
      this.exports,
      this.members,
      this.exportSymbol,
    );
  }
}

/** A symbol's declarations. Almost every symbol has exactly one, so that case is stored inline. */
export const enum GrowingDeclsKind {
  None,
  One,
  Many,
}
export type GrowingDecls =
  | { readonly kind: GrowingDeclsKind.None }
  | { readonly kind: GrowingDeclsKind.One; readonly value: Decl }
  | { readonly kind: GrowingDeclsKind.Many; readonly value: Pinned<Vec<Decl>> };

export function growingDeclsPush(self: Ref<GrowingDecls>, decl: Decl): void {
  "use inline";
  const x = self.value;
  switch (x.kind) {
    case GrowingDeclsKind.None:
      self.value = { kind: GrowingDeclsKind.One, value: decl } as GrowingDecls;
      return;
    case GrowingDeclsKind.One: {
      const first = x.value;
      self.value = { kind: GrowingDeclsKind.Many, value: pinned(vecOf([first, decl])) } as GrowingDecls;
      return;
    }
    case GrowingDeclsKind.Many:
      x.value.push(decl);
      return;
  }
}

function vecGet(self: Pinned<Vec<GrowingSymbol>>, index: usize): BindSymbol | null {
  return index < self.length ? self.room[index].get() : null;
}

function vecFlags(self: Pinned<Vec<GrowingSymbol>>, index: usize): SymFlags | null {
  return index < self.length ? self.room[index].flags : null;
}

/** The fields every symbol needs. The rarely set ones are in `RestOfSymbol`. */
export class StoredSymbol implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly flags: SymFlags,
    readonly decls: StoredDecls,
    readonly parent: SymbolId,
    /** Index into `Symbols.rest`, or `FIRST_IS_VALUE` / `NO_VALUE` if the symbol has no entry there. */
    readonly rest: u32,
  ) {}

  withFlags(value: SymFlags): StoredSymbol {
    "use inline";
    return new StoredSymbol(this.name, /* flags */ value, this.decls, this.parent, this.rest);
  }

  withRest(value: u32): StoredSymbol {
    "use inline";
    return new StoredSymbol(this.name, this.flags, this.decls, this.parent, /* rest */ value);
  }

  withParent(value: SymbolId): StoredSymbol {
    "use inline";
    return new StoredSymbol(this.name, this.flags, this.decls, /* parent */ value, this.rest);
  }
}

/** `StoredSymbol.rest` for a symbol with no tables and no `exportSymbol` whose `valueDeclaration` is 0. */
const FIRST_IS_VALUE: u32 = 0xffffffff;

/** Like `FIRST_IS_VALUE`, but the symbol has no `valueDeclaration`. */
const NO_VALUE: u32 = 0xffffffff - 1;

const enum StoredDeclsKind {
  None,
  One,
  /** Index into `Symbols.many`. */
  Many,
}
type StoredDecls =
  | { readonly kind: StoredDeclsKind.None }
  | { readonly kind: StoredDeclsKind.One; readonly value: Decl }
  | { readonly kind: StoredDeclsKind.Many; readonly value: u32 };

/** Fields that most symbols leave at their defaults. */
class RestOfSymbol implements Value {
  constructor(
    readonly valueDeclaration: u32,
    readonly exports: TableId,
    readonly members: TableId,
    readonly exportSymbol: SymbolId,
  ) {}
}

export const SYM_FLAGS_GET_ACCESSOR: SymFlags = 1 << 27;

export const SYM_FLAGS_SET_ACCESSOR: SymFlags = 1 << 28;

export const SYM_FLAGS_ACCESSOR: SymFlags = SYM_FLAGS_GET_ACCESSOR | SYM_FLAGS_SET_ACCESSOR;

export const SYM_FLAGS_FUNCTION_SCOPED_VARIABLE: SymFlags = 1 << 0;

export const SYM_FLAGS_BLOCK_SCOPED_VARIABLE: SymFlags = 1 << 1;

export const SYM_FLAGS_VARIABLE: SymFlags = SYM_FLAGS_FUNCTION_SCOPED_VARIABLE | SYM_FLAGS_BLOCK_SCOPED_VARIABLE;

export const SYM_FLAGS_FUNCTION: SymFlags = 1 << 2;

export const SYM_FLAGS_CLASS: SymFlags = 1 << 3;

export const SYM_FLAGS_REGULAR_ENUM: SymFlags = 1 << 5;

export const SYM_FLAGS_CONST_ENUM: SymFlags = 1 << 19;

export const SYM_FLAGS_ENUM: SymFlags = SYM_FLAGS_REGULAR_ENUM | SYM_FLAGS_CONST_ENUM;

export const SYM_FLAGS_VALUE_MODULE: SymFlags = 1 << 6;

export const SYM_FLAGS_ENUM_MEMBER: SymFlags = 1 << 11;

/** `SymbolFlagsProperty`, of `bindExportAssignment`: `export default <expression>`, `export = <expression>`. */
export const SYM_FLAGS_PROPERTY: SymFlags = 1 << 12;

export const SYM_FLAGS_OBJECT_LITERAL: SymFlags = 1 << 24;

export const SYM_FLAGS_METHOD: SymFlags = 1 << 25;

export const SYM_FLAGS_VALUE: SymFlags =
  SYM_FLAGS_VARIABLE |
  SYM_FLAGS_FUNCTION |
  SYM_FLAGS_CLASS |
  SYM_FLAGS_ENUM |
  SYM_FLAGS_VALUE_MODULE |
  SYM_FLAGS_ENUM_MEMBER |
  SYM_FLAGS_PROPERTY |
  SYM_FLAGS_OBJECT_LITERAL |
  SYM_FLAGS_METHOD |
  SYM_FLAGS_ACCESSOR;

const SYM_FLAGS_ACCESSOR_EXCLUDES: SymFlags = SYM_FLAGS_VALUE & ~SYM_FLAGS_PROPERTY;

export const SYM_FLAGS_ALIAS: SymFlags = 1 << 10;

export const SYM_FLAGS_ALIAS_EXCLUDES: SymFlags = SYM_FLAGS_ALIAS;

/** Something assigns to the variable after its declaration. */
export const SYM_FLAGS_ASSIGNED: SymFlags = 1 << 13;

/** `SymbolFlagsAssignment`: declared by `bindDeferredExpandoAssignment`. */
export const SYM_FLAGS_ASSIGNMENT: SymFlags = 1 << 23;

export const SYM_FLAGS_BLOCK_SCOPED_VARIABLE_EXCLUDES: SymFlags = SYM_FLAGS_VALUE;

export const SYM_FLAGS_INTERFACE: SymFlags = 1 << 4;

export const SYM_FLAGS_TYPE_PARAMETER: SymFlags = 1 << 8;

export const SYM_FLAGS_TYPE_ALIAS: SymFlags = 1 << 9;

export const SYM_FLAGS_TYPE_LITERAL: SymFlags = 1 << 17;

export const SYM_FLAGS_TYPE: SymFlags =
  SYM_FLAGS_CLASS |
  SYM_FLAGS_INTERFACE |
  SYM_FLAGS_ENUM |
  SYM_FLAGS_TYPE_PARAMETER |
  SYM_FLAGS_TYPE_ALIAS |
  SYM_FLAGS_ENUM_MEMBER |
  SYM_FLAGS_TYPE_LITERAL;

export const SYM_FLAGS_CLASS_EXCLUDES: SymFlags =
  (SYM_FLAGS_VALUE | SYM_FLAGS_TYPE) & ~(SYM_FLAGS_VALUE_MODULE | SYM_FLAGS_INTERFACE | SYM_FLAGS_FUNCTION);

export const SYM_FLAGS_CLASS_MEMBER: SymFlags = SYM_FLAGS_METHOD | SYM_FLAGS_ACCESSOR | SYM_FLAGS_PROPERTY;

export const SYM_FLAGS_CONST: SymFlags = 1 << 14;

export const SYM_FLAGS_CONSTRUCTOR: SymFlags = 1 << 26;

export const SYM_FLAGS_CONST_ENUM_EXCLUDES: SymFlags = (SYM_FLAGS_VALUE | SYM_FLAGS_TYPE) & ~SYM_FLAGS_CONST_ENUM;

export const SYM_FLAGS_ENUM_MEMBER_EXCLUDES: SymFlags = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE;

/**
 * A name that other files can import but nothing in this file can refer to:
 * `export { a as b }`, `export default e`.
 */
export const SYM_FLAGS_EXPORT_ONLY: SymFlags = 1 << 18;

/**
 * `SymbolFlagsExportValue`: the local symbol of an exported value (`declareModuleMember`).
 * It isn't a value itself.
 */
export const SYM_FLAGS_EXPORT_VALUE: SymFlags = 1 << 22;

export const SYM_FLAGS_FUNCTION_EXCLUDES: SymFlags = SYM_FLAGS_VALUE & ~(SYM_FLAGS_FUNCTION | SYM_FLAGS_VALUE_MODULE | SYM_FLAGS_CLASS);

export const SYM_FLAGS_FUNCTION_SCOPED_VARIABLE_EXCLUDES: SymFlags = SYM_FLAGS_VALUE & ~SYM_FLAGS_FUNCTION_SCOPED_VARIABLE;

export const SYM_FLAGS_GET_ACCESSOR_EXCLUDES: SymFlags = SYM_FLAGS_VALUE & ~(SYM_FLAGS_SET_ACCESSOR | SYM_FLAGS_PROPERTY);

export const SYM_FLAGS_INTERFACE_EXCLUDES: SymFlags = SYM_FLAGS_TYPE & ~(SYM_FLAGS_INTERFACE | SYM_FLAGS_CLASS);

/** It's in `mergedSymbols` or it's transient. See `Files.canonical`. */
export const SYM_FLAGS_MERGED: SymFlags = 1 << 16;

export const SYM_FLAGS_METHOD_EXCLUDES: SymFlags = SYM_FLAGS_VALUE & ~SYM_FLAGS_METHOD;

export const SYM_FLAGS_NAMESPACE_MODULE: SymFlags = 1 << 7;

export const SYM_FLAGS_MODULE: SymFlags = SYM_FLAGS_VALUE_MODULE | SYM_FLAGS_NAMESPACE_MODULE;

/** `module` and `exports` in a CommonJS module. */
export const SYM_FLAGS_MODULE_EXPORTS: SymFlags = 1 << 20;

/**
 * `SymbolFlagsModuleMember`: the symbols that are in scope in a module or a namespace
 * because they are exported from it.
 */
export const SYM_FLAGS_MODULE_MEMBER: SymFlags =
  SYM_FLAGS_VARIABLE |
  SYM_FLAGS_FUNCTION |
  SYM_FLAGS_CLASS |
  SYM_FLAGS_INTERFACE |
  SYM_FLAGS_ENUM |
  SYM_FLAGS_MODULE |
  SYM_FLAGS_TYPE_ALIAS |
  SYM_FLAGS_ALIAS;

export const SYM_FLAGS_NAMESPACE: SymFlags = SYM_FLAGS_VALUE_MODULE | SYM_FLAGS_NAMESPACE_MODULE | SYM_FLAGS_ENUM;

export const SYM_FLAGS_PARAMETER: SymFlags = 1 << 15;

export const SYM_FLAGS_PARAMETER_EXCLUDES: SymFlags = SYM_FLAGS_VALUE;

export const SYM_FLAGS_PROPERTY_EXCLUDES: SymFlags = SYM_FLAGS_VALUE & ~(SYM_FLAGS_PROPERTY | SYM_FLAGS_ACCESSOR);

export const SYM_FLAGS_REGULAR_ENUM_EXCLUDES: SymFlags =
  (SYM_FLAGS_VALUE | SYM_FLAGS_TYPE) & ~(SYM_FLAGS_REGULAR_ENUM | SYM_FLAGS_VALUE_MODULE);

export const SYM_FLAGS_REPLACEABLE_BY_METHOD: SymFlags = 1 << 30;

export const SYM_FLAGS_SET_ACCESSOR_EXCLUDES: SymFlags = SYM_FLAGS_VALUE & ~(SYM_FLAGS_GET_ACCESSOR | SYM_FLAGS_PROPERTY);

export const SYM_FLAGS_SIGNATURE: SymFlags = 1 << 29;

/** `SymbolFlagsTransient`: created by `cloneSymbol`, not by the binder. */
export const SYM_FLAGS_TRANSIENT: SymFlags = 1 << 21;

export const SYM_FLAGS_TYPE_ALIAS_EXCLUDES: SymFlags = SYM_FLAGS_TYPE;

export const SYM_FLAGS_TYPE_PARAMETER_EXCLUDES: SymFlags = SYM_FLAGS_TYPE & ~SYM_FLAGS_TYPE_PARAMETER;

export const SYM_FLAGS_VALUE_MODULE_EXCLUDES: SymFlags =
  SYM_FLAGS_VALUE & ~(SYM_FLAGS_FUNCTION | SYM_FLAGS_CLASS | SYM_FLAGS_REGULAR_ENUM | SYM_FLAGS_VALUE_MODULE);

/** A loaded file's symbols, stored compactly. Merging and linking append transient symbols. */
export class Symbols implements Value {
  constructor(
    readonly list: Inline<Pinned<Vec<StoredSymbol>>>,
    readonly rest: Inline<Pinned<Vec<RestOfSymbol>>>,
    readonly many: Inline<Pinned<Vec<Lasting<Decl[]>>>>,
  ) {}

  moved(): Symbols {
    return new Symbols(this.list.moved(), this.rest.moved(), this.many.moved());
  }

  become(this: Pinned<Symbols>, other: Symbols): void {
    this.list.become(other.list);
    this.rest.become(other.rest);
    this.many.become(other.many);
  }

  getUsize(this: Pinned<Symbols>, index: usize): BindSymbol | null {
    return this.get(index);
  }

  flags(this: Pinned<Symbols>, index: usize): SymFlags | null {
    "use inline";
    return index < this.list.length ? this.list.room[index].flags : null;
  }

  countWith(this: Pinned<Symbols>, flags: SymFlags): usize {
    let count: usize = 0;
    for (const symbol of this.list.all()) count += bitOf((symbol.flags & flags) !== 0);
    return count;
  }

  len(this: Pinned<Symbols>): usize {
    return this.list.length;
  }

  /**
   * Returns the symbol at `index`. Only the first lookup can fail and nothing here can panic, so once this is inlined
   * the compiler drops the work for fields the caller never reads.
   */
  get(this: Pinned<Symbols>, index: usize): BindSymbol | null {
    "use inline";
    if (index >= this.list.length) return null;
    return this.decode(this.list.room[index]);
  }

  decode(this: Pinned<Symbols>, symbol: StoredSymbol): BindSymbol {
    // `FIRST_IS_VALUE` and `NO_VALUE` are always out of range, so they fall back to the defaults.
    const at = symbol.rest;
    let rest: RestOfSymbol;
    if (at < this.rest.length) {
      const rest2 = this.rest.room[at];
      // Only a symbol with a table, an export symbol or a later value declaration has one.
      rest = rest2;
    } else {
      rest = new RestOfSymbol(
        /* valueDeclaration */ symbol.rest === NO_VALUE ? 0xffffffff : 0,
        /* exports */ TABLE_ID_NONE,
        /* members */ TABLE_ID_NONE,
        /* exportSymbol */ SYMBOL_ID_NONE,
      );
    }
    const { name: x, flags: x2, decls: x3 } = symbol;
    let decls: Lasting<Decl[]>;
    switch (x3.kind) {
      case StoredDeclsKind.None:
        decls = [];
        break;
      case StoredDeclsKind.One: {
        const decl = x3.value;
        decls = [decl];
        break;
      }
      case StoredDeclsKind.Many: {
        const at = x3.value;
        decls = at < this.many.length ? this.many.room[at] : [];
        break;
      }
    }
    return new BindSymbol(
      /* name */ x,
      /* flags */ x2,
      decls,
      rest.valueDeclaration,
      symbol.parent,
      rest.exports,
      rest.members,
      rest.exportSymbol,
    );
  }

  at(this: Pinned<Symbols>, index: usize): BindSymbol {
    return this.get(index)!;
  }

  reserveExact(this: Pinned<Symbols>, additional: usize): void {
    this.list.reserve(additional);
  }

  /** Appends `symbol`. Two or more declarations are copied into `arena`. */
  push(this: Pinned<Symbols>, symbol: BindSymbol): void {
    let decls: StoredDecls;
    if (symbol.decls.length === 0) {
      decls = { kind: StoredDeclsKind.None };
    } else if (symbol.decls.length === 1) {
      const decl = symbol.decls[0];
      decls = { kind: StoredDeclsKind.One, value: decl };
    } else {
      const all = symbol.decls;
      this.many.push(allocSliceCopy(all));
      decls = { kind: StoredDeclsKind.Many, value: (this.many.length - 1) >>> 0 };
    }
    const isPlain2 = tableIdIsNone(symbol.exports) && tableIdIsNone(symbol.members) && symbolIdIsNone(symbol.exportSymbol);
    let rest: u32;
    if (symbol.valueDeclaration === 0 && isPlain2) {
      rest = FIRST_IS_VALUE;
    } else if (symbol.valueDeclaration === 0xffffffff && isPlain2) {
      rest = NO_VALUE;
    } else {
      const valueDeclaration = symbol.valueDeclaration;
      this.rest.push(new RestOfSymbol(valueDeclaration, symbol.exports, symbol.members, symbol.exportSymbol));
      rest = (this.rest.length - 1) >>> 0;
    }
    this.list.push(new StoredSymbol(symbol.name, symbol.flags, decls, symbol.parent, rest));
  }

  setRest(this: Pinned<Symbols>, index: usize, rest: RestOfSymbol): void {
    const isPlain2 = tableIdIsNone(rest.exports) && tableIdIsNone(rest.members) && symbolIdIsNone(rest.exportSymbol);
    const at = this.list.room[index].rest;
    if ((at === FIRST_IS_VALUE || at === NO_VALUE) && rest.valueDeclaration === 0 && isPlain2) {
      this.list.room[index] = this.list.room[index].withRest(FIRST_IS_VALUE);
      return;
    }
    if ((at === FIRST_IS_VALUE || at === NO_VALUE) && rest.valueDeclaration === 0xffffffff && isPlain2) {
      this.list.room[index] = this.list.room[index].withRest(NO_VALUE);
      return;
    }
    if (at === FIRST_IS_VALUE || at === NO_VALUE) {
      this.list.room[index] = this.list.room[index].withRest(this.rest.length);
      this.rest.push(rest);
      return;
    }
    this.rest.room[at] = rest;
  }

  setParent(this: Pinned<Symbols>, id: SymbolId, parent: SymbolId): void {
    "use inline";
    this.list.room[id] = this.list.room[id].withParent(parent);
  }

  setValueDeclaration(this: Pinned<Symbols>, id: SymbolId, valueDeclaration: u32): void {
    const symbol = this.at(id);
    const rest = new RestOfSymbol(valueDeclaration, symbol.exports, symbol.members, symbol.exportSymbol);
    this.setRest(id, rest);
  }

  /** Moves the lists to `arena` so that the thread that owns it can append to them. */
  transferTo(this: Pinned<Symbols>): void {
    "use inline";
    transferArena(this.list);
    transferArena(this.rest);
    transferArena(this.many);
  }

  /** Copies the lists into `arena`, for a program that shares the file with other programs. */
  copyIn(this: Pinned<Symbols>): Symbols {
    "use inline";
    return new Symbols(copyOf(this.list.all()), copyOf(this.rest.all()), copyOf(this.many.all()));
  }
}

/**
 * Converts the binder's symbols. Each list is allocated at its exact final size, with space for the symbol that
 * the merge adds for each `import * as ns`. Without that space the merge, which is single-threaded, would have to
 * copy the lists.
 */
function SYMBOLS_of(symbols: Lasting<GrowingSymbol[]>): Symbols {
  let plain: usize = 0;
  let many: usize = 0;
  let namespaces: usize = 0;
  for (const it of symbols) {
    const x2 = it.decls;
    let x: Lasting<Decl[]>;
    switch (x2.kind) {
      case GrowingDeclsKind.None:
        x = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = x2.value;
        x = [decl];
        break;
      }
      case GrowingDeclsKind.Many: {
        const decls = x2.value;
        x = decls.all();
        break;
      }
    }
    plain += bitOf(
      tableIdIsNone(it.exports) &&
        tableIdIsNone(it.members) &&
        symbolIdIsNone(it.exportSymbol) &&
        (it.valueDeclaration === 0 || it.valueDeclaration === 0xffffffff),
    );
    many += bitOf(x.length > 1);
    namespaces += bitOf(x.some(x3 => x3.kind === DeclKind.ImportNamespace));
  }
  const all = pinned(new Symbols(new Vec<StoredSymbol>(), new Vec<RestOfSymbol>(), new Vec<Lasting<Decl[]>>()));
  all.list.moveTo(shelves().symbols.take(symbols.length + namespaces));
  all.rest.reserve(symbols.length - plain + namespaces);
  all.many.reserve(many);
  for (const symbol of symbols) all.push(symbol.get());
  return all.moved();
}

function copyOf<T_>(list: Lasting<T_[]>): Vec<T_> {
  "use inline";
  const copy_ = pinned(roomy<T_>(list.length));
  copy_.add(list);
  return copy_.moved();
}

/**
 * `SetValueDeclaration`: returns true if `node` replaces `valueDeclaration`. "Non-assignment
 * declarations take precedence over assignment declarations and non-namespace declarations take
 * precedence over namespace declarations."
 */
export function replacesValueDeclaration(valueDeclaration: Decl | null, node: Decl): boolean {
  // `isAssignmentDeclaration`
  if (valueDeclaration === null) return true;
  const holds =
    (valueDeclaration.kind === DeclKind.ModuleExports ||
      valueDeclaration.kind === DeclKind.ExportsProperty ||
      valueDeclaration.kind === DeclKind.Expando ||
      valueDeclaration.kind === DeclKind.ThisProperty) &&
    !(
      node.kind === DeclKind.ModuleExports ||
      node.kind === DeclKind.ExportsProperty ||
      node.kind === DeclKind.Expando ||
      node.kind === DeclKind.ThisProperty
    );
  return holds || (valueDeclaration.kind === DeclKind.Module && node.kind !== DeclKind.Module);
}

export const enum ScopeKindTag {
  File,
  Module,
  Fn,
  Block,
  Class,
  Interface,
  /** The type parameters of a type alias. */
  TypeAlias,
  /** The key of a mapped type, or the `infer` type parameters of a conditional type. */
  TypeParams,
  Enum,
  /**
   * Encloses the constraints and defaults of a function's type parameters. It declares nothing.
   * It's nested in the function's scope and only identifies which part of the function contains
   * a name. See `Bound.isVisibleFrom`.
   */
  TypeParamList,
  /**
   * Same for the parameters: their types, patterns and defaults. Only a function with a block
   * body has one.
   */
  Param,
  /** Same for the return type. */
  ReturnType,
  /**
   * Encloses a conditional type's `extends` type. It declares nothing. The `infer` type
   * parameters are declared in the parent scope, which also encloses the true branch, and can't
   * be referenced from here. See `Bound.isVisibleFrom`.
   */
  Extends,
  /**
   * Encloses the constraint of an `infer T extends ..`. It declares `T` again, which can be
   * referenced from here.
   */
  InferConstraint,
  /**
   * Encloses a static class member, including its decorators but not a computed name. It
   * declares nothing. It's nested in the class's scope, whose type parameters can't be
   * referenced from here. See `Bound.typeParameterOutOfReach`.
   */
  StaticMember,
  /** Same for the computed name of a class or interface member. */
  ComputedName,
  /** Same for a class's `extends` expression, without its type arguments. */
  BaseExpression,
  /**
   * Encloses the computed name of a method or an accessor, which is a child of that function. It
   * declares nothing. From here, `arguments` is that function's.
   */
  FunctionName,
  /**
   * Encloses the computed name and the initializer of a non-static class property, if class
   * fields aren't emitted unchanged and the class has a constructor with a body. That
   * constructor is stored here. It declares nothing. Neither the constructor's declarations nor
   * the names they shadow can be referenced from here. See
   * `Bound.propertyWithInvalidInitializer`.
   */
  PropertyDeclaration,
  /** Same for the property's type. */
  PropertyType,
  /** `With`, `FieldInitializer`, `ClassDecorators` and `ImplicitBlock` declare nothing and exist only with `BindOptions.runtime`. */
  With,
  FieldInitializer,
  /** Encloses code that is written in the class and runs outside it: `Bound.runtimeParentScope`. */
  ClassDecorators,
  ImplicitBlock,
}
export type ScopeKind =
  | { readonly kind: ScopeKindTag.File }
  | { readonly kind: ScopeKindTag.Module; readonly value: ModuleId }
  | { readonly kind: ScopeKindTag.Fn; readonly value: FnId }
  | { readonly kind: ScopeKindTag.Block }
  | { readonly kind: ScopeKindTag.Class; readonly value: ClassId }
  | { readonly kind: ScopeKindTag.Interface; readonly value: InterfaceId }
  | { readonly kind: ScopeKindTag.TypeAlias; readonly value: AliasId }
  | { readonly kind: ScopeKindTag.TypeParams }
  | { readonly kind: ScopeKindTag.Enum; readonly value: EnumId }
  | { readonly kind: ScopeKindTag.TypeParamList; readonly value: FnId }
  | { readonly kind: ScopeKindTag.Param; readonly value: FnId }
  | { readonly kind: ScopeKindTag.ReturnType; readonly value: FnId }
  | { readonly kind: ScopeKindTag.Extends }
  | { readonly kind: ScopeKindTag.InferConstraint }
  | { readonly kind: ScopeKindTag.StaticMember }
  | { readonly kind: ScopeKindTag.ComputedName }
  | { readonly kind: ScopeKindTag.BaseExpression }
  | { readonly kind: ScopeKindTag.FunctionName; readonly value: FnId }
  | { readonly kind: ScopeKindTag.PropertyDeclaration; readonly first: MemberId; readonly second: FnId }
  | { readonly kind: ScopeKindTag.PropertyType; readonly first: MemberId; readonly second: FnId }
  | { readonly kind: ScopeKindTag.With; readonly value: StmtId }
  | { readonly kind: ScopeKindTag.FieldInitializer; readonly value: MemberId }
  | { readonly kind: ScopeKindTag.ClassDecorators; readonly value: ClassId }
  | { readonly kind: ScopeKindTag.ImplicitBlock; readonly value: FnId };

export class Scope implements Value {
  constructor(
    readonly parent: ScopeId,
    readonly kind: ScopeKind,
    readonly locals: TableId,
    /**
     * A module's, namespace's or enum's symbol, whose exports are in scope wherever they were
     * declared.
     */
    readonly symbol: SymbolId,
    /** `NodeFlagsExportContext` */
    readonly isExportContext: boolean,
  ) {}

  withIsExportContext(value: boolean): Scope {
    "use inline";
    return new Scope(this.parent, this.kind, this.locals, this.symbol, /* isExportContext */ value);
  }
}

/** The result of `GetAssignmentTarget`. */
export const enum AssignmentTargetKind {
  /** The left side of `=`, or of a compound assignment operator. */
  Assign,
  /** The operand of `++` or `--`. */
  Unary,
  /** The target that the head of a `for`-`in` or `for`-`of` assigns to. */
  ForInOrOf,
}
export type AssignmentTarget =
  | { readonly kind: AssignmentTargetKind.Assign; readonly value: u8 }
  | { readonly kind: AssignmentTargetKind.Unary }
  | { readonly kind: AssignmentTargetKind.ForInOrOf };

export function moduleInstanceStateCmp(self: ModuleInstanceState, other: ModuleInstanceState): int {
  return orderOf(self, other);
}

/** `ModuleInstanceState`, in the same order, because comparisons use the numeric value. */
export const enum ModuleInstanceState {
  NonInstantiated,
  Instantiated,
  ConstEnumOnly,
}

/** `AccessKind` */
const enum AccessKind {
  Read,
  Write,
  ReadWrite,
}

/** `AssignmentKind` */
export const enum AssignmentKind {
  None,
  Definite,
  Compound,
}

/** The direct parent of an expression or a statement. */
export const enum ParentKind {
  None,
  File,
  Expr,
  Stmt,
  VarInit,
  ParamDefault,
  PatPropDefault,
  PatElemDefault,
  /** The value of an object literal property or a JSX attribute. */
  Prop,
  /** The computed name of an object literal property that isn't a method or an accessor. */
  PropKey,
  /** The computed name of a binding element. */
  PatKey,
  /**
   * The computed name of a class, interface or type literal member. Control flow treats it as
   * part of the member.
   */
  MemberKey,
  /**
   * The computed name of an object literal method or accessor. Control flow treats it as part of
   * the method.
   */
  MethodKey,
  /**
   * A member's initializer. Also the operand of a `typeof` in a class property's type or initializer, unless a
   * function is in between.
   */
  MemberInit,
  /** An arrow function's expression body, or a statement in a function body. */
  FnBody,
  EnumInit,
  Case,
  ClassExtends,
  /** A class decorator. This and the next two are evaluated at the class's position. */
  ClassDecorator,
  /** A class member's decorator. */
  MemberDecorator,
  /** A decorator on a parameter of a class member. */
  ParamDecorator,
  Module,
}
export type Parent =
  | { readonly kind: ParentKind.None }
  | { readonly kind: ParentKind.File }
  | { readonly kind: ParentKind.Expr; readonly value: ExprId }
  | { readonly kind: ParentKind.Stmt; readonly value: StmtId }
  | { readonly kind: ParentKind.VarInit; readonly value: VarDeclId }
  | { readonly kind: ParentKind.ParamDefault; readonly value: ParamId }
  | { readonly kind: ParentKind.PatPropDefault; readonly value: PatPropId }
  | { readonly kind: ParentKind.PatElemDefault; readonly value: PatElemId }
  | { readonly kind: ParentKind.Prop; readonly value: PropId }
  | { readonly kind: ParentKind.PropKey; readonly value: PropId }
  | { readonly kind: ParentKind.PatKey; readonly value: PatPropId }
  | { readonly kind: ParentKind.MemberKey; readonly value: MemberId }
  | { readonly kind: ParentKind.MethodKey; readonly value: PropId }
  | { readonly kind: ParentKind.MemberInit; readonly value: MemberId }
  | { readonly kind: ParentKind.FnBody; readonly value: FnId }
  | { readonly kind: ParentKind.EnumInit; readonly value: EnumMemberId }
  | { readonly kind: ParentKind.Case; readonly value: CaseId }
  | { readonly kind: ParentKind.ClassExtends; readonly value: ClassId }
  | { readonly kind: ParentKind.ClassDecorator; readonly value: ClassId }
  | { readonly kind: ParentKind.MemberDecorator; readonly value: MemberId }
  | { readonly kind: ParentKind.ParamDecorator; readonly value: ParamId }
  | { readonly kind: ParentKind.Module; readonly value: ModuleId };

/** A `Parent` packed into 32 bits, which is how the lists store it. */
export type PackedParent = u32;

const enum Tag {
  None,
  File,
  Expr,
  Stmt,
  VarInit,
  ParamDefault,
  PatPropDefault,
  PatElemDefault,
  Prop,
  PropKey,
  PatKey,
  MemberKey,
  MethodKey,
  MemberInit,
  FnBody,
  EnumInit,
  Case,
  ClassExtends,
  ClassDecorator,
  MemberDecorator,
  ParamDecorator,
  Module,
}

const TAG_BITS: u32 = 5;

export function packedParentFrom(it: Parent): PackedParent {
  "use inline";
  const tag = it.kind as int as Tag;
  let id: u32;
  switch (it.kind) {
    case ParentKind.None:
    case ParentKind.File:
      id = 0;
      break;
    case ParentKind.Expr:
      id = it.value;
      break;
    case ParentKind.Stmt:
      id = it.value;
      break;
    case ParentKind.VarInit:
      id = it.value;
      break;
    case ParentKind.ParamDefault:
      id = it.value;
      break;
    case ParentKind.PatPropDefault:
      id = it.value;
      break;
    case ParentKind.PatElemDefault:
      id = it.value;
      break;
    case ParentKind.Prop:
      id = it.value;
      break;
    case ParentKind.PropKey:
      id = it.value;
      break;
    case ParentKind.PatKey:
      id = it.value;
      break;
    case ParentKind.MemberKey:
      id = it.value;
      break;
    case ParentKind.MethodKey:
      id = it.value;
      break;
    case ParentKind.MemberInit:
      id = it.value;
      break;
    case ParentKind.FnBody:
      id = it.value;
      break;
    case ParentKind.EnumInit:
      id = it.value;
      break;
    case ParentKind.Case:
      id = it.value;
      break;
    case ParentKind.ClassExtends:
      id = it.value;
      break;
    case ParentKind.ClassDecorator:
      id = it.value;
      break;
    case ParentKind.MemberDecorator:
      id = it.value;
      break;
    case ParentKind.ParamDecorator:
      id = it.value;
      break;
    case ParentKind.Module:
      id = it.value;
      break;
  }
  return ((id << TAG_BITS) | tag) >>> 0;
}

export function packedParentGet(self: PackedParent): Parent {
  const tag = self & ((1 << TAG_BITS) - 1);
  // The arithmetic shift sign-extends, so a packed `NONE` unpacks to `u32::MAX`.
  const id = castUnsignedI32(castSignedU32(self) >> TAG_BITS);
  switch (tag) {
    case 2:
      return { kind: ParentKind.Expr, value: id };
    case 3:
      return { kind: ParentKind.Stmt, value: id };
    case 4:
      return { kind: ParentKind.VarInit, value: id };
    case 5:
      return { kind: ParentKind.ParamDefault, value: id };
    case 6:
      return { kind: ParentKind.PatPropDefault, value: id };
    case 7:
      return { kind: ParentKind.PatElemDefault, value: id };
    case 8:
      return { kind: ParentKind.Prop, value: id };
    case 9:
      return { kind: ParentKind.PropKey, value: id };
    case 10:
      return { kind: ParentKind.PatKey, value: id };
    case 11:
      return { kind: ParentKind.MemberKey, value: id };
    case 12:
      return { kind: ParentKind.MethodKey, value: id };
    case 13:
      return { kind: ParentKind.MemberInit, value: id };
    case 14:
      return { kind: ParentKind.FnBody, value: id };
    case 15:
      return { kind: ParentKind.EnumInit, value: id };
    case 16:
      return { kind: ParentKind.Case, value: id };
    case 17:
      return { kind: ParentKind.ClassExtends, value: id };
    case 18:
      return { kind: ParentKind.ClassDecorator, value: id };
    case 19:
      return { kind: ParentKind.MemberDecorator, value: id };
    case 20:
      return { kind: ParentKind.ParamDecorator, value: id };
    case 21:
      return { kind: ParentKind.Module, value: id };
    case 1:
      return { kind: ParentKind.File };
  }
  return { kind: ParentKind.None };
}

export function parentFrom(decorated: DecoratorOwner): Parent {
  "use inline";
  switch (decorated.kind) {
    case DecoratorOwnerKind.Class:
      return { kind: ParentKind.ClassDecorator, value: decorated.value };
    case DecoratorOwnerKind.Member:
      return { kind: ParentKind.MemberDecorator, value: decorated.value };
    case DecoratorOwnerKind.Param:
      return { kind: ParentKind.ParamDecorator, value: decorated.value };
  }
}

export const enum FnOwnerKind {
  None,
  Expr,
  Stmt,
  Member,
  Type,
}
export type FnOwner =
  | { readonly kind: FnOwnerKind.None }
  | { readonly kind: FnOwnerKind.Expr; readonly value: ExprId }
  | { readonly kind: FnOwnerKind.Stmt; readonly value: StmtId }
  | { readonly kind: FnOwnerKind.Member; readonly value: MemberId }
  | { readonly kind: FnOwnerKind.Type; readonly value: TypeNodeId };

export function fnOwnerTextOfExpressionOrDeclaration(self: FnOwner, hir: Pinned<FileInInArena>): [u32, u32] | null {
  if (self.kind === FnOwnerKind.Expr) {
    const written = self.value;
    return [hir.exprs[written].pos, hir.exprs[written].end];
  }
  if (self.kind === FnOwnerKind.Stmt) {
    const declared = self.value;
    return [hir.stmts[declared].loc.pos, hir.stmts[declared].loc.end];
  }
  return null;
}

export const enum MemberOwnerKind {
  None,
  Class,
  Interface,
  TypeLiteral,
}
export type MemberOwner =
  | { readonly kind: MemberOwnerKind.None }
  | { readonly kind: MemberOwnerKind.Class; readonly value: ClassId }
  | { readonly kind: MemberOwnerKind.Interface; readonly value: InterfaceId }
  | { readonly kind: MemberOwnerKind.TypeLiteral; readonly value: TypeNodeId };

/** `bind`: returns `includes` and `excludes` for an object literal member or a JSX attribute. */
export function flagsOfProperty(kind: PropKind): [SymFlags, SymFlags] | null {
  switch (kind) {
    case PropKind.Init:
    case PropKind.Shorthand:
      return [SYM_FLAGS_PROPERTY, SYM_FLAGS_PROPERTY_EXCLUDES];
    case PropKind.Method:
      // `IsObjectLiteralMethod`
      return [SYM_FLAGS_METHOD, SYM_FLAGS_VALUE];
    case PropKind.Getter:
      return [SYM_FLAGS_GET_ACCESSOR, SYM_FLAGS_GET_ACCESSOR_EXCLUDES];
    case PropKind.Setter:
      return [SYM_FLAGS_SET_ACCESSOR, SYM_FLAGS_SET_ACCESSOR_EXCLUDES];
    default:
      return null;
  }
}

/**
 * `bind`, `bindPropertyWorker`: returns `includes` and `excludes` for a class, interface or type
 * literal member.
 */
export function flagsOfMember(member: Member): [SymFlags, SymFlags] | null {
  switch (member.kind) {
    case MemberKind.Property:
      if ((member.flags & FLAGS_ACCESSOR) !== 0) return [SYM_FLAGS_ACCESSOR, SYM_FLAGS_ACCESSOR_EXCLUDES];
      return [SYM_FLAGS_PROPERTY, SYM_FLAGS_PROPERTY_EXCLUDES];
    case MemberKind.Method:
      return [SYM_FLAGS_METHOD, SYM_FLAGS_METHOD_EXCLUDES];
    case MemberKind.Getter:
      return [SYM_FLAGS_GET_ACCESSOR, SYM_FLAGS_GET_ACCESSOR_EXCLUDES];
    case MemberKind.Setter:
      return [SYM_FLAGS_SET_ACCESSOR, SYM_FLAGS_SET_ACCESSOR_EXCLUDES];
    case MemberKind.Constructor:
      return [SYM_FLAGS_CONSTRUCTOR, 0];
    case MemberKind.CallSignature:
    case MemberKind.ConstructSignature:
    case MemberKind.IndexSignature:
      return [SYM_FLAGS_SIGNATURE, 0];
    default:
      return null;
  }
}

export const enum PatParentKind {
  None,
  Var,
  Param,
  Prop,
  Elem,
}
export type PatParent =
  | { readonly kind: PatParentKind.None }
  | { readonly kind: PatParentKind.Var; readonly value: VarDeclId }
  | { readonly kind: PatParentKind.Param; readonly value: ParamId }
  | { readonly kind: PatParentKind.Prop; readonly first: PatId; readonly second: PatPropId }
  | { readonly kind: PatParentKind.Elem; readonly first: PatId; readonly second: PatElemId };

/** `node.Initializer()` of the variable declaration, the parameter or the binding element. */
export function patParentInitializer(self: PatParent, hir: Pinned<FileInInArena>): ExprId {
  "use inline";
  switch (self.kind) {
    case PatParentKind.Var: {
      const d = self.value;
      return hir.varDecls[d].init;
    }
    case PatParentKind.Param: {
      const p = self.value;
      return hir.params[p].default_;
    }
    case PatParentKind.Prop: {
      const prop = self.second;
      return hir.patProps[prop].default_;
    }
    case PatParentKind.Elem: {
      const elem = self.second;
      return hir.patElems[elem].default_;
    }
    case PatParentKind.None:
      return EXPR_ID_NONE;
  }
}

/** True if the variable declaration or the parameter has a type annotation. */
export function patParentHasTypeAnnotation(self: PatParent, hir: Pinned<FileInInArena>): boolean {
  "use inline";
  if (self.kind === PatParentKind.Var) {
    const d = self.value;
    return typeNodeIdIsSome(hir.varDecls[d].ty);
  }
  if (self.kind === PatParentKind.Param) {
    const p = self.value;
    return typeNodeIdIsSome(hir.params[p].ty);
  }
  return false;
}

/** `hasDotDotDotToken` of the binding element. */
export function patParentHasDotDotDotToken(self: PatParent, hir: Pinned<FileInInArena>): boolean {
  "use inline";
  switch (self.kind) {
    case PatParentKind.Prop: {
      const prop = self.second;
      return hir.patProps[prop].isRest;
    }
    case PatParentKind.Elem: {
      const elem = self.second;
      return hir.patElems[elem].isRest;
    }
    case PatParentKind.Var:
    case PatParentKind.Param:
    case PatParentKind.None:
      return false;
  }
}

export const enum ClassOwnerKind {
  Expr,
  Stmt,
}
export type ClassOwner =
  { readonly kind: ClassOwnerKind.Expr; readonly value: ExprId } | { readonly kind: ClassOwnerKind.Stmt; readonly value: StmtId };

/** The class expression or declaration, as the `Parent` of the nodes directly inside the class. */
export function classOwnerToParent(self: ClassOwner): Parent {
  "use inline";
  if (self.kind === ClassOwnerKind.Expr) return { kind: ParentKind.Expr, value: self.value };
  return { kind: ParentKind.Stmt, value: self.value };
}

/** `node.End()` of the class, or 0 if the binder didn't reach it. */
export function classOwnerEnd(self: ClassOwner, hir: Pinned<FileInInArena>): u32 {
  "use inline";
  if (self.kind === ClassOwnerKind.Expr) {
    const e = self.value;
    return hir.exprs[e].end;
  }
  const s = self.value;
  return s < hir.stmts.length ? hir.stmts[s].loc.end : 0;
}

export const enum FlowTargetKind {
  /** The declaration initializes what its pattern binds. */
  Var,
  /** A binding element gets its value. */
  Pat,
  /** The target of an assignment, `++`, `--`, or a `for`-`in`/`of` without a declaration. */
  Expr,
}
export type FlowTarget =
  | { readonly kind: FlowTargetKind.Var; readonly value: VarDeclId }
  | { readonly kind: FlowTargetKind.Pat; readonly value: PatId }
  | { readonly kind: FlowTargetKind.Expr; readonly value: ExprId };

export const enum FlowKind {
  Unreachable,
  /**
   * The start of a function, a property with an initializer, a namespace body or the file. For a
   * method, an accessor or a property, it comes before the decorators and the computed name.
   * `outer` is the flow node where the function expression, the arrow function, or the method or
   * accessor of an object literal or class expression is evaluated. `arrow` is set for an arrow
   * function, which doesn't have its own `this`.
   */
  Start,
  /**
   * The start of an immediately invoked `async` function or generator. Outer narrowings still
   * apply, as in `getControlFlowContainer`. An immediately invoked function that's neither, like
   * a static block, doesn't start a new flow. The enclosing control flow continues through it
   * (`bindContainer`).
   */
  StartInvoked,
  /** A join of several paths. A contiguous range of `Bound.flowEdges`. */
  Label,
  Loop,
  Assign,
  Cond,
  /** The `switch` was entered at clause `from` (see `enteredClauses`), or at none if that's `NO_CLAUSE`. */
  Switch,
  /** A call that may assert something or never return. */
  Call,
  /**
   * After a `finally` block. A walk back through the block from here only follows `instead`'s
   * antecedents, not all the antecedents of `label`, which is the start of the block.
   */
  Reduce,
  /** `a.push(x)`, `a[i] = x` on an evolving array. */
  ArrayMutation,
}
export type Flow =
  | { readonly kind: FlowKind.Unreachable }
  | { readonly kind: FlowKind.Start; readonly outer: FlowId; readonly arrow: boolean }
  | { readonly kind: FlowKind.StartInvoked; readonly outer: FlowId; readonly arrow: boolean }
  | { readonly kind: FlowKind.Label; readonly start: u32; readonly len: u32 }
  | { readonly kind: FlowKind.Loop; readonly start: u32; readonly len: u32 }
  | { readonly kind: FlowKind.Assign; readonly before: FlowId; readonly target: FlowTarget }
  | { readonly kind: FlowKind.Cond; readonly before: FlowId; readonly expr: ExprId; readonly sense: boolean }
  | { readonly kind: FlowKind.Switch; readonly before: FlowId; readonly stmt: StmtId; readonly from: u32 }
  | { readonly kind: FlowKind.Call; readonly before: FlowId; readonly call: ExprId }
  | { readonly kind: FlowKind.Reduce; readonly before: FlowId; readonly label: FlowId; readonly instead: FlowId }
  | { readonly kind: FlowKind.ArrayMutation; readonly before: FlowId; readonly expr: ExprId };

/** `Switch.from` on the path that enters no clause. */
export const FLOW_NO_CLAUSE: u32 = 0xffffffff;

export function flowEntersNoClause(self: Flow): boolean {
  "use inline";
  if (self.kind === FlowKind.Switch) {
    if (self.from === FLOW_NO_CLAUSE) return true;
  }
  return false;
}

/** Returns a range of `edges` (`BoundIn::flowEdges`) or a single node. */
export function flowAntecedents(self: Flow, edges: Lasting<FlowId[]>): Lasting<FlowId[]> {
  let start: u32;
  let len: u32;
  switch (self.kind) {
    case FlowKind.Unreachable:
      return [];
    case FlowKind.Label: {
      const { start: start2, len: len2 } = self;
      start = start2;
      len = len2;
      break;
    }
    case FlowKind.Loop: {
      const { start: start2, len: len2 } = self;
      start = start2;
      len = len2;
      break;
    }
    case FlowKind.Start: {
      const before = self.outer;
      return [before];
    }
    case FlowKind.StartInvoked: {
      const before = self.outer;
      return [before];
    }
    case FlowKind.Reduce:
      return [self.before];
    case FlowKind.ArrayMutation:
      return [self.before];
    case FlowKind.Cond:
      return [self.before];
    case FlowKind.Switch:
      return [self.before];
    case FlowKind.Assign:
      return [self.before];
    case FlowKind.Call:
      return [self.before];
  }
  return subarray(edges, start, (start + len) >>> 0);
}

/**
 * Returns `ClauseStart` and `ClauseEnd` of a `Flow.Switch` with `from`. As in `bindCaseBlock`, clauses without
 * statements share a node with the first clause after them that has statements.
 */
export function enteredClauses(hir: Pinned<FileInInArena>, cases: Span<CaseId>, from: u32): [usize, usize] {
  if (from === FLOW_NO_CLAUSE) return [0, 0];
  let last: usize = from;
  while (last + 1 < cases.len && hir.cases[cases.at(last)].body.isEmpty()) last++;
  return [from, last + 1];
}

/** TypeScript's limit on nested `getTypeAtFlowNode` calls. At this depth it gives up and reports TS2563. */
export const MAX_FLOW_DEPTH: u32 = 2000;

/** One `Flow.Loop` node, as `measureFlow` sees it. */
class Loop implements Value {
  constructor(
    readonly label: u32,
    /** The last node of the loop body. */
    readonly end: u32,
    /** Length of the longest path through the loop body. */
    readonly body: u32,
    /** The most depth that a loop nested in this one can add. */
    readonly nested: u32,
  ) {}

  withEnd(value: u32): Loop {
    "use inline";
    return new Loop(this.label, /* end */ value, this.body, this.nested);
  }

  withBody(value: u32): Loop {
    "use inline";
    return new Loop(this.label, this.end, /* body */ value, this.nested);
  }

  withNested(value: u32): Loop {
    "use inline";
    return new Loop(this.label, this.end, this.body, /* nested */ value);
  }
}

export function measureFlow(flow: Lasting<Flow[]>, edges: Lasting<FlowId[]>, shared: Lasting<u64[]>): [u32, boolean] {
  const below = pinned(scrapOfWords().filled(flow.length, 0));
  // Longest backward path from each node, ignoring back edges. A back edge points to a higher index, and so does `NONE`.
  const loops = pinned(new Vec<Loop>());
  const reduced = pinned(new Vec<[u32, u32]>());
  let longest: u32 = 0;
  for (let i = 0; i < flow.length; i++) {
    const node = flow[i];
    let longestBefore: u32 = 0;
    for (const before of flowAntecedents(node, edges)) if (before < i) longestBefore = Math.max(longestBefore, below.room[before]);
    const length = (1 + longestBefore) >>> 0;
    below.room[i] = length;
    longest = Math.max(longest, length);
    if (node.kind === FlowKind.Loop) loops.push(new Loop(/* label */ i >>> 0, /* end */ i >>> 0, /* body */ 0, /* nested */ 0));
    else if (node.kind === FlowKind.Reduce) reduced.push([node.label, i >>> 0]);
  }
  if (loops.length === 0) return [longest, false];
  const all = loops.all();
  for (let i = 0; i < all.length; i++) {
    for (const back of flowAntecedents(flow[all[i].label], edges)) {
      if (!(flowIdIsSome(back) && back > all[i].label)) continue;
      all[i] = all[i].withEnd(Math.max(all[i].end, back));
      all[i] = all[i].withBody(Math.max(all[i].body, Math.max(below.room[back] - below.room[all[i].label], 0)));
    }
  }
  const dependsOnOrder = hasLoopTypesThatDependOnOrder(flow, edges, shared, loops.all(), reduced);
  // For each loop label, the most depth that following its back edge can add.
  const deeperFrom = pinned(new Vec<[u32, u32]>());
  const open = pinned(new Vec<Loop>());
  for (const it of loops.all()) {
    while (open.length > 0 && open.room[open.length - 1].end < it.label) {
      const openIt = open.length > 0 ? open.pop() : null;
      if (openIt !== null) {
        const deeper = saturatingAddU32(openIt.body, Math.max(openIt.nested, 1));
        deeperFrom.push([openIt.label, deeper]);
        const last = open.length - 1;
        if (open.length > 0) open.room[last] = open.room[last].withNested(Math.max(open.room[last].nested, deeper));
      }
    }
    open.push(it);
  }
  while (open.length !== 0) {
    const it = open.length > 0 ? open.pop() : null;
    if (it !== null) {
      // The walk visits the label once more before it notices that the loop is already in progress.
      const deeper = saturatingAddU32(it.body, Math.max(it.nested, 1));
      deeperFrom.push([it.label, deeper]);
      const last = open.length - 1;
      if (open.length > 0) open.room[last] = open.room[last].withNested(Math.max(open.room[last].nested, deeper));
    }
  }
  const deeperFromAll = deeperFrom.all();
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const [, item] of deeperFromAll) {
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  const deepest = best ?? 0;
  if (saturatingAddU32(longest, deepest) < MAX_FLOW_DEPTH) return [(longest + deepest) >>> 0, dependsOnOrder];
  const above = pinned(scrapOfWords().filled(flow.length, 0));
  // The longest path and the deepest loop may be in different functions, which makes that sum too high. It only matters
  // near the limit, so only then pair each loop with the longest path that really leads to its label.
  // `above[i]`: the longest path from any node back to `i`, not counting `i`.
  for (let i = flow.length - 1; i >= 0; i--) {
    const node = flow[i];
    for (const before of flowAntecedents(node, edges)) {
      if (before >= i) continue;
      above.room[before] = Math.max(above.room[before], (above.room[i] + 1) >>> 0);
    }
  }
  const all2 = deeperFrom.all();
  let best2: u32 | null = null;
  let top2: u32 | null = null;
  for (const item of all2) {
    const item2 = saturatingAddU32(item[1], (above.room[item[0]] + 1) >>> 0);
    if (top2 === null || orderOf(item2, top2) >= 0) {
      best2 = item2;
      top2 = item2;
    }
  }
  const depth = Math.max(longest, best2 ?? 0);
  return [depth, dependsOnOrder];
}

/** One `finally` block that control can fall out of, as `hasLoopTypesThatDependOnOrder` sees it. */
class FinallyBlock implements Value {
  constructor(
    /** The label at the start of the block. It counts as part of the block. */
    public label: u32,
    /** The first node after the block. */
    public firstAfter: u32,
    /** Index + 1 of the `finally` block around this one, or 0. */
    public parent: u32,
    /** How many `Flow.Reduce` nodes the block has: one for each of leaving it normally, by `return` and by an exception. */
    public reduces: u32,
    /** The lowest and highest node outside the block that follows a node inside it without going through a `Reduce`. */
    public leftFor: [u32, u32] | null,
    public isInLoop: boolean,
    /** Some node in the block has several successors, so a walk caches its type. */
    public hasSharedNode: boolean,
  ) {}

  moved(): FinallyBlock {
    return new FinallyBlock(this.label, this.firstAfter, this.parent, this.reduces, this.leftFor, this.isInLoop, this.hasSharedNode);
  }

  become(this: Pinned<FinallyBlock>, other: FinallyBlock): void {
    this.label = other.label;
    this.firstAfter = other.firstAfter;
    this.parent = other.parent;
    this.reduces = other.reduces;
    this.leftFor = other.leftFor;
    this.isInLoop = other.isInLoop;
    this.hasSharedNode = other.hasSharedNode;
  }
}

/**
 * Computes `BoundIn::hasLoopTypesThatDependOnOrder`. `loops` is sorted by label. `reduced` holds the label and the
 * index of each `Flow.Reduce`.
 *
 * What a walk sees inside a `finally` block depends on how it got there. Each `Reduce` node limits the block's
 * antecedents in its own way, and a jump out of the block doesn't limit them at all. That view can end up in the type
 * cached for a loop in three ways:
 * 1. The loop is inside the block.
 * 2. The block is inside the loop and something leaves it without a `Reduce`. A walk that came through a `Reduce` follows
 *    the back edge into the block again, and the limit is still on.
 * 3. The block has two ways out and a node whose type the walk caches. The walk enters the block one way, caches the
 *    type, and reuses it when it enters the other way, on behalf of a loop that comes after the block or is around it.
 */
function hasLoopTypesThatDependOnOrder(
  flow: Lasting<Flow[]>,
  edges: Lasting<FlowId[]>,
  shared: Lasting<u64[]>,
  loops: Lasting<Loop[]>,
  reduced: Pinned<Vec<[u32, u32]>>,
): boolean {
  if (reduced.length === 0) return false;
  sharedSortUnstable3<u32, u32>(reduced.all());
  const blocks = pinned(new Records<FinallyBlock>());
  const all = reduced.all();
  for (const [label, reduce] of all) {
    const last = blocks.length - 1;
    if (blocks.length > 0) {
      const lastBlock = blocks.room[last];
      if (lastBlock.label === label) {
        lastBlock.reduces = (lastBlock.reduces + 1) >>> 0;
        continue;
      }
    }
    blocks.push(
      new FinallyBlock(
        label,
        /* firstAfter */ reduce,
        /* parent */ 0,
        /* reduces */ 1,
        /* leftFor */ null,
        /* isInLoop */ false,
        /* hasSharedNode */ false,
      ),
    );
  }
  let next = blocks.all();
  let endOfLoops: u32 = 0;
  let endOfBlocks: u32 = 0;
  for (const it of loops) {
    for (;;) {
      const left = next;
      if (!(left.length > 0 && left[0].label < it.label)) break;
      next = subarray(left, 1);
      const block: Pinned<FinallyBlock> | null = left[0];
      if (block === null) break;
      block.isInLoop = block.label <= endOfLoops;
      endOfBlocks = Math.max(endOfBlocks, block.firstAfter);
    }
    if (it.label < endOfBlocks) return true;
    endOfLoops = Math.max(endOfLoops, it.end);
  }
  for (const item of next) item.isInLoop = item.label <= endOfLoops;
  const blockOf = pinned(vecOf<u32>(filled<u32>(flow.length, 0)));
  // `block_of[i]`: index + 1 of the innermost block that contains node `i`, or 0.
  const open = pinned(new Vec<u32>());
  let next2: u32 = 0;
  const blockOfAll = blockOf.all();
  const count = blockOfAll.length;
  for (let i = 0; i < count; i++) {
    while (open.length > 0 && blocks.room[open.room[open.length - 1]].firstAfter <= i) if (open.length > 0) open.pop();
    const at = next2;
    if (at < blocks.length) {
      const it = blocks.room[at];
      if (it.label === i) {
        it.parent = open.length > 0 ? (open.room[open.length - 1] + 1) >>> 0 : 0;
        open.push(next2);
        next2 = (next2 + 1) >>> 0;
      }
    }
    if (open.length > 0) {
      const it = open.room[open.length - 1];
      blockOfAll[i] = (it + 1) >>> 0;
      const at = Math.trunc(i / 64);
      const word = at < shared.length ? shared[at] : 0n;
      blocks.room[it].hasSharedNode ||= ((word >> u64(i % 64)) & 1n) !== 0n;
    }
  }
  // Look at every kind of node, not only labels. The binder drops a label that has a single antecedent, so after
  // `for (;;) { try {} finally { if (a) break; } }` the next statement follows a node inside the block directly.
  const flowCount = flow.length;
  for (let i = 0; i < flowCount; i++) {
    const node = flow[i];
    for (const from of flowAntecedents(node, edges)) {
      if (!(from < blockOf.length && blockOf.room[from] !== 0)) continue;
      const block = blockOf.room[from];
      const at = block - 1;
      const blocksBlock = blocks.room[at];
      if ((i >= blocksBlock.label && i < blocksBlock.firstAfter) || (node.kind === FlowKind.Reduce && node.label === blocksBlock.label))
        continue;
      const [lowest, highest]: [u32, u32] = blocksBlock.leftFor ?? [i, i];
      blocksBlock.leftFor = [Math.min(lowest, i), Math.max(highest, i)];
    }
  }
  // Inner blocks come after the blocks around them. What leaves an inner block may leave the outer one too.
  const end = blocks.length;
  for (let i = end - 1; i >= 0; i--) {
    const parent = blocks.room[i].parent;
    const leftFor = blocks.room[i].leftFor;
    const hasSharedNode = blocks.room[i].hasSharedNode;
    if (leftFor !== null && blocks.room[i].isInLoop) return true;
    const at = wrappingSub(parent, 1);
    if (at >= blocks.length) continue;
    const blocksParent = blocks.room[at];
    blocksParent.hasSharedNode ||= hasSharedNode;
    const all: Lasting<[u32, u32][]> = leftFor !== null ? [leftFor] : [];
    for (const part of all) {
      for (const to of [part[0], part[1]] as const) {
        if (to <= blocksParent.label || blocksParent.firstAfter <= to) {
          const [lowest, highest]: [u32, u32] = blocksParent.leftFor ?? [to, to];
          blocksParent.leftFor = [Math.min(lowest, to), Math.max(highest, to)];
        }
      }
    }
  }
  const isMixed = pinned(vecOf(filled<boolean>(blocks.length, false)));
  // `is_mixed[i]`: a walk can enter block `i`, or a block around it, in two ways and reuse a cached type there.
  const blocksEnd = blocks.length;
  for (let i = 0; i < blocksEnd; i++) {
    const it = blocks.room[i];
    const waysOut = (it.reduces + bitOf(it.leftFor !== null)) >>> 0;
    isMixed.room[i] = waysOut > 1 && it.hasSharedNode;
    if (isMixed.room[i] && it.isInLoop) return true;
    isMixed.room[i] ||= it.parent !== 0 && isMixed.room[it.parent - 1];
  }
  const isMixedAll = isMixed.all();
  const first = positionFrom(0, isMixedAll.length, i => isMixedAll[i]);
  if (first === null) return false;
  // Is there a loop from which a walk gets back to such a block?
  const firstLabel = blocks.room[first].label;
  const leadsToBlock = pinned(vecOf(filled(flow.length - firstLabel, false)));
  for (let i = firstLabel; i < flow.length; i++) {
    const node = flow[i];
    const nodeAntecedents = flowAntecedents(node, edges);
    leadsToBlock.room[i - firstLabel] =
      (blockOf.room[i] !== 0 && isMixed.room[blockOf.room[i] - 1]) ||
      nodeAntecedents.some(x => x >= firstLabel && x < i && leadsToBlock.room[x - firstLabel]);
    if (leadsToBlock.room[i - firstLabel] && node.kind === FlowKind.Loop) return true;
  }
  return false;
}

export class FnInfo implements Value {
  constructor(
    readonly owner: FnOwner,
    readonly scope: ScopeId,
    /** The enclosing function-like. */
    readonly enclosing: FnId,
    /** The `return` statements, as a range of `Bound.ids`. */
    readonly returns: IdList<StmtId>,
    /**
     * The yield expressions `forEachYieldExpression` finds, including those in the static blocks
     * of classes nested in it. A static block itself has none.
     */
    readonly yields: IdList<ExprId>,
    /** `Unreachable` if control can't fall off the end. */
    readonly end: FlowId,
    /**
     * `ReturnFlowNode`: the exit of a constructor, a static block or a function that the enclosing
     * control flow continues through. A `return` or falling off the end leads here.
     */
    readonly exit: FlowId,
    /**
     * `NodeFlagsContainsThis`: it contains a `this` expression or type, possibly inside arrow
     * functions, function types or signatures.
     */
    readonly containsThis: boolean,
    /** It's a signature or a function type inside a conditional type. */
    readonly isInConditionalType: boolean,
    readonly isContextSensitive: boolean | null,
    /** A parameter without a type annotation has a default or a pattern for a name, or the function has a rest parameter and a body. */
    readonly mayInferParameterTypes: boolean,
  ) {}

  withOwner(value: FnOwner): FnInfo {
    "use inline";
    return new FnInfo(
      /* owner */ value,
      this.scope,
      this.enclosing,
      this.returns,
      this.yields,
      this.end,
      this.exit,
      this.containsThis,
      this.isInConditionalType,
      this.isContextSensitive,
      this.mayInferParameterTypes,
    );
  }

  withEnclosing(value: FnId): FnInfo {
    "use inline";
    return new FnInfo(
      this.owner,
      this.scope,
      /* enclosing */ value,
      this.returns,
      this.yields,
      this.end,
      this.exit,
      this.containsThis,
      this.isInConditionalType,
      this.isContextSensitive,
      this.mayInferParameterTypes,
    );
  }

  withReturns(value: IdList<StmtId>): FnInfo {
    "use inline";
    return new FnInfo(
      this.owner,
      this.scope,
      this.enclosing,
      /* returns */ value,
      this.yields,
      this.end,
      this.exit,
      this.containsThis,
      this.isInConditionalType,
      this.isContextSensitive,
      this.mayInferParameterTypes,
    );
  }

  withYields(value: IdList<ExprId>): FnInfo {
    "use inline";
    return new FnInfo(
      this.owner,
      this.scope,
      this.enclosing,
      this.returns,
      /* yields */ value,
      this.end,
      this.exit,
      this.containsThis,
      this.isInConditionalType,
      this.isContextSensitive,
      this.mayInferParameterTypes,
    );
  }
}

/**
 * The syntactic position of an `infer T`, for the positions `getInferredTypeParameterConstraint`
 * handles.
 */
export const enum InferPositionKind {
  /** `Ref<.., infer T, ..>`, with the type reference and the argument index. */
  TypeArgument,
  /** `[...infer T]`, `(...args: infer T) => void` */
  Rest,
  /** `` `${infer T}` `` */
  Template,
  /** `{ [K in infer T]: .. }` */
  MappedKey,
  /** `{ [K in X]: E } extends { [_ in Y]: infer T } ? ..`, with the mapped type that's checked. */
  MappedTemplate,
}
export type InferPosition =
  | { readonly kind: InferPositionKind.TypeArgument; readonly first: TypeNodeId; readonly second: u32 }
  | { readonly kind: InferPositionKind.Rest }
  | { readonly kind: InferPositionKind.Template }
  | { readonly kind: InferPositionKind.MappedKey }
  | { readonly kind: InferPositionKind.MappedTemplate; readonly value: MappedId };

/** `declareSymbolEx`, where `symbol.Flags&excludes != 0`: `decl` conflicts with `symbol`. */
export class Redeclaration implements Value {
  constructor(
    readonly symbol: SymbolId,
    /** `len(symbol.Declarations)` at that point. */
    readonly count: u32,
    readonly decl: Decl,
    /** The error code reported at each of those declarations and at `decl`. */
    readonly code: u32,
  ) {}
}

/** Side tables parallel to the vectors of a `File`. */
export class BoundInGrowable {
  constructor(
    /** Holds the long lists of side tables that own them. */
    public block: true,
    /** The HIR was too deep to bind. No other field is filled in. */
    public ranOutOfStack: boolean,
    /** `Bound.unboundIn` */
    public isUnbound: boolean,
    /** These are the side tables of `Host.readPartSeenByEveryFile`. */
    public isBoundInPart: boolean,
    readonly symbols: Inline<Pinned<Vec<GrowingSymbol>>>,
    readonly scopes: Inline<Pinned<Vec<Scope>>>,
    /** Each table is a contiguous range of `entries`, in symbol creation order. */
    readonly tables: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly entries: Inline<Pinned<Vec<[SemaAtom, SymbolId]>>>,
    /** The index in `entries` of each name of a table with more than `SCANNED` names. */
    readonly largeTables: Inline<Pinned<HashMapHashMap<[TableId, SemaAtom], u32, typeof OfTableIdAndAtomAtom>>>,
    /**
     * A Bloom filter with one hash function over the names in the `locals` of the scopes that have
     * no `symbol` and aren't the file scope. Its length in words is a power of two, or zero if
     * those scopes declare nothing. See `scopeToResolveFrom`.
     */
    readonly nestedNames: Inline<Pinned<Vec<u64>>>,
    readonly ids: Inline<Pinned<Vec<u32>>>,
    /** The file as a module. Its exports are what other files can import. */
    public fileSymbol: SymbolId,
    /**
     * `exportStars.Declarations`: every `export * from spec`, with the module or namespace symbol
     * that contains it.
     */
    readonly exportStars: Inline<Pinned<Vec<[SymbolId, StmtId]>>>,
    /**
     * `declare module "name"` whose container is the file, or an ambient module at the top level
     * of a script. One entry per symbol, which all declarations of a name in one container share.
     * The flag is set for a local of a file without module syntax, where it declares the module.
     * Any other is merged by `mergeModuleAugmentation` or not at all.
     */
    readonly ambientModules: Inline<Pinned<Vec<[SemaAtom, SymbolId, boolean]>>>,
    /**
     * `file.PatternAmbientModules`: a module whose name has exactly one `*` and that augments
     * nothing, wherever it is declared. One entry for each declaration.
     */
    readonly patternAmbientModules: Inline<Pinned<Vec<[SemaAtom, SymbolId]>>>,
    /**
     * `declare global { }` at the top level of a module, or directly inside an ambient module at
     * the top level of a script. The exports of these symbols are global.
     */
    readonly globalAugmentations: Inline<Pinned<Vec<SymbolId>>>,
    readonly redeclarations: Inline<Pinned<Vec<Redeclaration>>>,
    /** `export as namespace N` */
    readonly umdGlobals: Inline<Pinned<Vec<[SemaAtom, SymbolId]>>>,
    /**
     * `file.Imports()`: the module specifiers in the file that are resolved, in order of first
     * occurrence.
     * `collectModuleReferences`
     */
    readonly specifiers: Inline<Pinned<Vec<SemaAtom>>>,
    /**
     * `file.ModuleAugmentations`: the names of the modules that a module augments, except those it
     * imports. Resolved after `specifiers`.
     */
    readonly moduleAugmentations: Inline<Pinned<Vec<SemaAtom>>>,
    /**
     * The specifiers of the import and export statements directly inside the ambient modules a
     * script declares, and the names of the modules augmented there. They're resolved unless
     * relative.
     */
    readonly ambientSpecifiers: Inline<Pinned<Vec<SemaAtom>>>,
    /** `CommonJSModuleIndicator`: the expression that marks the file as a CommonJS module. */
    public commonjsIndicator: ExprId | null,
    /**
     * `declareCommonJSVariable`: `module.Members["exports"]`, or `NONE` if there's no such
     * `module`.
     */
    public moduleExportsProperty: SymbolId,
    /**
     * `getResolvedSymbol` of an identifier, or `NONE` if nothing in this file declares it. Also
     * `node.Symbol` of a `Decl.Expando` and of an object literal, where `NONE` means it hasn't
     * been created yet. See `symbolOfExpandoInitializer`.
     */
    readonly exprSymbol: Inline<Pinned<Vec<SymbolId>>>,
    readonly exprParent: Inline<Pinned<Vec<PackedParent>>>,
    /**
     * The flow node at a name, a `this`, a `super`, and a narrowable `a.b` or `a[b]`
     * (`isNarrowableReference`).
     * `UNREACHABLE` for everything else.
     */
    readonly exprFlow: Inline<Pinned<Vec<FlowId>>>,
    readonly stmtParent: Inline<Pinned<Vec<PackedParent>>>,
    /** The enclosing scope of a statement. */
    readonly stmtScope: Inline<Pinned<Vec<ScopeId>>>,
    /** The enclosing scope of a type. */
    readonly typeScope: Inline<Pinned<Vec<ScopeId>>>,
    /**
     * `isResolvedByTypeAlias`: between the type node and a type alias there are only nodes that
     * resolve their parts eagerly.
     */
    readonly typeByAlias: Inline<Pinned<Vec<boolean>>>,
    /** The `this` types inside a type literal, where they are invalid. `getThisType` */
    readonly thisInTypeLiteral: Inline<Pinned<HashSet<TypeNodeId, typeof OfTypeNodeId>>>,
    /**
     * `null` if the binder didn't reach the node. The parser can leave unreferenced nodes (a
     * construct dropped during error recovery, an annotation in a parenthesized list that isn't an
     * arrow function, `<T>(x)` parsed as a cast). They have no symbol, scope or owner, so a pass
     * over a whole vector has to skip them. The same goes for `memberOwner`, `fns[..].owner` and
     * `typeParamScope`.
     */
    readonly patParent: Inline<Pinned<Vec<PatParent>>>,
    readonly patSymbol: Inline<Pinned<Vec<SymbolId>>>,
    readonly propOwner: Inline<Pinned<Vec<ExprId>>>,
    readonly memberSymbol: Inline<Pinned<Vec<SymbolId>>>,
    /**
     * `node.Symbol` for a parameter property and for a member of an object literal that has
     * symbols.
     */
    readonly propertySymbol: Inline<Pinned<HashMapHashMap<Decl, SymbolId, typeof OfBindDecl>>>,
    readonly memberOwner: Inline<Pinned<Vec<MemberOwner>>>,
    /** The scope that encloses a member's type, function and initializer. */
    readonly memberScope: Inline<Pinned<Vec<ScopeId>>>,
    readonly paramFn: Inline<Pinned<Vec<FnId>>>,
    readonly typeParamSymbol: Inline<Pinned<Vec<SymbolId>>>,
    /** The scope that declares a type parameter (its class, interface, function, alias, ...). */
    readonly typeParamScope: Inline<Pinned<Vec<ScopeId>>>,
    readonly fns: Inline<Pinned<Vec<FnInfo>>>,
    /**
     * Indexed by function. True if `requiresScopeChange` is true for some parameter, in which case
     * names in its parameters resolve to variables of its body.
     */
    readonly requiresScopeChange: Inline<Pinned<Vec<boolean>>>,
    /**
     * `node.Symbol`. For an unnamed function expression and for an arrow function, `NONE` means it
     * hasn't been created yet. See `symbolOfExpandoInitializer`.
     */
    readonly fnSymbol: Inline<Pinned<Vec<SymbolId>>>,
    readonly classSymbol: Inline<Pinned<Vec<SymbolId>>>,
    readonly classOwner: Inline<Pinned<Vec<ClassOwner>>>,
    readonly classScope: Inline<Pinned<Vec<ScopeId>>>,
    readonly interfaceSymbol: Inline<Pinned<Vec<SymbolId>>>,
    /**
     * The scope that an interface, an enum, a module or a namespace creates. Its enclosing scope
     * is the parent of that scope.
     */
    readonly interfaceScope: Inline<Pinned<Vec<ScopeId>>>,
    /** `NodeFlagsContainsThis` of an interface declaration. */
    readonly interfaceContainsThis: Inline<Pinned<Vec<boolean>>>,
    readonly enumScope: Inline<Pinned<Vec<ScopeId>>>,
    readonly moduleScope: Inline<Pinned<Vec<ScopeId>>>,
    readonly aliasSymbol: Inline<Pinned<Vec<SymbolId>>>,
    readonly aliasScope: Inline<Pinned<Vec<ScopeId>>>,
    readonly enumSymbol: Inline<Pinned<Vec<SymbolId>>>,
    readonly enumMemberSymbol: Inline<Pinned<Vec<SymbolId>>>,
    readonly enumMemberOwner: Inline<Pinned<Vec<EnumId>>>,
    readonly moduleSymbol: Inline<Pinned<Vec<SymbolId>>>,
    /** `GetModuleInstanceState`, by `ModuleId`. */
    readonly moduleInstanceState: Inline<Pinned<Vec<ModuleInstanceState>>>,
    readonly varStmt: Inline<Pinned<Vec<StmtId>>>,
    /** The identifiers that are assigned to, keyed by the variable they resolve to. */
    readonly assignments: Inline<Pinned<Vec<[SymbolId, ExprId]>>>,
    /** The expressions that are (part of) the operand of a `typeof` in a type. Sorted. */
    readonly typeQueryOperands: Inline<Pinned<Vec<ExprId>>>,
    /**
     * The object and array literals that are the target of an assignment, or part of one: those that
     * `bindAssignmentTargetFlow` goes through. Sorted.
     */
    readonly assignmentPatterns: Inline<Pinned<Vec<ExprId>>>,
    /** Every expression is bound, so `assignmentPatterns` lacks none. */
    public listsAssignmentPatterns: boolean,
    /**
     * The expressions at or under a node that is in tsgo's AST but that `checkSourceFile` never
     * reaches: an element of an `extends` clause of a class after the first, the `e` of `[e]` in
     * an enum, the `X` of `for (var of X)`. Sorted.
     */
    readonly uncheckedExprs: Inline<Pinned<Vec<ExprId>>>,
    /** The type nodes under one of those, and the type arguments of a `super` call. Sorted. */
    readonly uncheckedTypes: Inline<Pinned<Vec<TypeNodeId>>>,
    /**
     * The position of each `infer T` whose position implies a constraint on `T`. Ordered by type
     * parameter.
     */
    readonly inferPositions: Inline<Pinned<Vec<[TypeParamId, InferPosition]>>>,
    /** The assignments and calls that `bindDeferredExpandoAssignment` gives a symbol. Sorted. */
    readonly expandoDeclarations: Inline<Pinned<Vec<ExprId>>>,
    /**
     * The symbol of each `this[k] = v` with a dynamic name, and the table that declares it, in
     * binding order. See `computedSymbolInTable`.
     */
    readonly computedSymbols: Inline<Pinned<Vec<[TableId, SymbolId]>>>,
    readonly caseStmt: Inline<Pinned<Vec<StmtId>>>,
    /** The flow node at the start of each statement. */
    readonly stmtFlow: Inline<Pinned<Vec<FlowId>>>,
    /**
     * The flow node at the end of a `case` that is followed by another, if that end is reachable.
     * `NONE` otherwise.
     */
    readonly caseFallthrough: Inline<Pinned<Vec<FlowId>>>,
    /**
     * Each `var` declared in a block, which it's hoisted out of, or directly in a static block,
     * with its enclosing scope.
     */
    readonly hoistedVars: Inline<Pinned<Vec<[PatId, ScopeId]>>>,
    /** Decorators on nodes that can't be decorated. No further errors are reported inside them. */
    readonly rejectedDecorators: Inline<Pinned<Vec<ExprId>>>,
    /** The labeled statements that no `break` or `continue` refers to. */
    readonly unusedLabels: Inline<Pinned<Vec<StmtId>>>,
    readonly importScope: Inline<Pinned<Vec<ScopeId>>>,
    readonly importEqualsScope: Inline<Pinned<Vec<ScopeId>>>,
    readonly exportScope: Inline<Pinned<Vec<ScopeId>>>,
    /** The enclosing scope of an expression that doesn't create a scope, for the few that need it. */
    readonly exprScope: Inline<Pinned<HashMapHashMap<ExprId, ScopeId, typeof OfExprId>>>,
    /**
     * `lookupSymbolForPrivateIdentifierDeclaration`: maps `a.#x`, and the `#x` of `#x in a` (its
     * left operand), to the innermost enclosing class that declares an `#x`. There's no entry if
     * no enclosing class does.
     */
    readonly privateClass: Inline<Pinned<HashMapHashMap<ExprId, ClassId, typeof OfExprId>>>,
    /**
     * The members of interfaces, type literals and object literals that are named `#x`, each with
     * its `GetContainingClass`. `getDeclarationName` names them like an `#x` of that class.
     */
    readonly privateNamesOutsideClassBodies: Inline<Pinned<Vec<[Decl, ClassId]>>>,
    /**
     * The classes whose symbols `GetSymbolNameForPrivateIdentifier` passes to `GetSymbolId`,
     * ordered by the first call for each.
     */
    readonly classesOfPrivateNames: Inline<Pinned<Vec<ClassId>>>,
    /**
     * The identifiers that resolve to nothing declared in the file, each with its enclosing scope:
     * globals, members that another file merges into an enclosing namespace or enum, or errors.
     * Sorted by expression.
     */
    readonly freeIdents: Inline<Pinned<Vec<[ExprId, ScopeId]>>>,
    /**
     * The identifiers that resolve only to an import or another alias, each with its enclosing
     * scope. It takes the whole program to tell whether the alias is a value. Sorted by
     * expression.
     */
    readonly aliasIdents: Inline<Pinned<Vec<[ExprId, ScopeId]>>>,
    /** The `arguments` identifiers that refer to the arguments of an enclosing function. Sorted. */
    readonly argumentsObjects: Inline<Pinned<Vec<ExprId>>>,
    /**
     * The identifiers that have an `associatedDeclarationForContainingInitializerOrBindingName`
     * and aren't `withinDeferredContext`. Each comes with that declaration's name.
     */
    readonly identifiersInParameters: Inline<Pinned<Vec<[ExprId, PatId]>>>,
    /** `checkUnmatchedJSDocParameters`: the `@param` tags that match no parameter, as start and code. */
    readonly jsdocParamErrors: Inline<Pinned<Vec<u32>>>,
    /**
     * The identifiers named `arguments` that aren't expressions and that
     * `containsArgumentsReference` passes to `getResolvedSymbol`, unless the result is
     * `argumentsSymbol`. Each comes with its enclosing scope and the result, which is `NONE` if
     * nothing in this file declares it.
     */
    readonly namesResolvedForArguments: Inline<Pinned<Vec<[Node, ScopeId, SymbolId]>>>,
    readonly flow: Inline<Pinned<Vec<Flow>>>,
    readonly flowEdges: Inline<Pinned<Vec<FlowId>>>,
    /**
     * `FlowFlagsShared`, one bit per node of `flow`. Set if the node is the antecedent of more
     * than one node.
     */
    readonly flowShared: Inline<Pinned<Vec<u64>>>,
    /**
     * Upper bound on how deep `getTypeAtFlowNode` calls can nest in a walk of `flow`. See
     * `canReachFlowDepthLimit`.
     */
    public flowDepth: u32,
    /**
     * TypeScript caches the type of a reference at a loop label, from whichever walk gets there first. A walk that starts
     * after a `finally` block sees fewer antecedents for that block than other walks do. If such a walk can fill the cache,
     * the cached type depends on which reference was checked first. `hasLoopTypesThatDependOnOrder`, the function,
     * lists the ways that can happen.
     */
    public hasLoopTypesThatDependOnOrder: boolean,
    /**
     * Only `bindForLintIn` fills in this field and the ones after it. Otherwise they're
     * empty.
     *
     * For each expression: `2 * ExprTag + 1` if it's a `Dot`, an `Index` or a `Call` whose `Chain`
     * isn't `No`, and `2 * ExprTag` otherwise. `NOT_REACHED` if the binder doesn't reach it
     * (`exprParent` is `Parent.None`) or if it's `ExprKind.Missing`.
     */
    readonly exprKinds: Inline<Pinned<Buf>>,
    /** How many of `exprKinds` are 0, 1, 2 and so on, up to `2 * ExprTag::COUNT`. */
    readonly exprKindCounts: Inline<Pinned<Vec<u32>>>,
    /**
     * How many statements, types and patterns there are of each kind, reached or not, and a few
     * other counts. See `kindCounts`. If it isn't empty, every statement has a `stmtParent`
     * and every type has a `typeScope`.
     */
    readonly kindCounts: Inline<Pinned<Vec<u32>>>,
    readonly runtime: Inline<Pinned<RuntimeBindingsIn<RuntimeTablesInGrowable>>>,
  ) {}

  findInTable(table: TableId, name: SemaAtom): SymbolId | null {
    const entries = this.entriesToScan(table);
    if (entries === null) return this.findInLargeTable(table, name);
    let found: [u32, u32] | null = null;
    for (const entry of entries) {
      if (entry[0] === name) {
        found = entry;
        break;
      }
    }
    return found !== null ? found[1] : null;
  }

  findInLargeTable(table: TableId, name: SemaAtom): SymbolId | null {
    "use noinline";
    const entryIndex = this.largeTables.lookUp([table, name]);
    if (entryIndex === undefined) return null;
    return this.entries.room[entryIndex][1];
  }

  bindingKind(symbol: SymbolId): BindingKind {
    "use inline";
    const all = this.runtime.tables!.declarations.bindingKinds;
    const kind = symbol < all.length ? all.room[symbol] : null;
    return kind ?? BindingKind.NoBinding;
  }

  symbolScope(symbol: SymbolId): ScopeId {
    "use inline";
    const all = this.runtime.tables!.declarations.symbolScopes;
    const scope = symbol < all.length ? all.room[symbol] : null;
    return scope ?? SCOPE_ID_NONE;
  }

  ownBindingOfDecoratedClass(inner: SymbolId): SymbolId | null {
    const ownBindings = this.runtime.tables!.declarations.ownBindingsOfDecoratedClasses;
    return findSymbol<SymbolId>(ownBindings.all(), inner, u32Cmp);
  }

  functionFlags(function_: FnId): FunctionFlags {
    "use inline";
    const all = this.runtime.tables!.functionFlags;
    const flags = function_ < all.length ? all.room[function_] : null;
    return flags ?? 0;
  }

  isMappedArgument(hir: Pinned<FileInInArena>, symbol: SymbolId, namesLieOnObjectPrototype: boolean): boolean {
    const at = this.symbolScope(symbol);
    const scope = at < this.scopes.length ? this.scopes.room[at] : null;
    const scopeKind = scope !== null ? scope.kind : null;
    if (!(scopeKind !== null && scopeKind.kind === ScopeKindTag.Fn)) return false;
    const function_ = scopeKind.value;
    const flags = this.functionFlags(function_);
    if (
      (flags & FUNCTION_FLAGS_USES_ARGUMENTS) !== FUNCTION_FLAGS_USES_ARGUMENTS ||
      !hasMappedArguments(hir, { kind: CodeUnitKind.Function, value: function_ })
    )
      return false;
    let otherWays: FunctionFlags =
      FUNCTION_FLAGS_HANDS_ARGUMENTS_ON | FUNCTION_FLAGS_HAS_ARGUMENTS_VARIABLE | FUNCTION_FLAGS_HAS_DIRECT_EVAL;
    if (namesLieOnObjectPrototype) otherWays |= FUNCTION_FLAGS_MAY_READ_ABOVE_ARGUMENTS;
    const references = this.runtime.tables!.references;
    if ((flags & (otherWays | FUNCTION_FLAGS_READS_ELEMENTS_OF_ARGUMENTS)) === 0 && !hasBit(references.evalVisibleSymbols.all(), symbol))
      return false;
    if (
      this.runtime.tables!.declarations.declaredSymbols.all().some(([declaration, target]) => {
        return target === symbol && declaration.kind === DeclKind.Fn;
      })
    ) {
      return false;
    }
    const stores = references.stores.all();
    const firstStore = partitionPoint(stores, 0, stores.length, store => u32Cmp(store.symbol, symbol) < 0);
    return (
      this.symbol(symbol).decls.some(x => x.kind === DeclKind.Var || x.kind === DeclKind.Require) ||
      (flags & otherWays) !== 0 ||
      hasBit(references.evalVisibleSymbols.all(), symbol) ||
      (firstStore < stores.length && stores[firstStore].symbol === symbol)
    );
  }

  isOutsideBodyVariables(binding: Binding): boolean {
    let function_: FnId;
    if (binding.kind === BindingTag.Symbol && this.bindingKind(binding.value) === BindingKind.Parameter) {
      const symbol = binding.value;
      const kind = this.scopes.room[this.symbolScope(symbol)].kind;
      if (kind.kind === ScopeKindTag.Fn) function_ = kind.value;
      else return false;
    } else if (binding.kind === BindingTag.Arguments && binding.value.kind === CodeUnitKind.Function) {
      function_ = binding.value.value;
    } else {
      return false;
    }
    const flags = this.functionFlags(function_);
    let holds: boolean = (flags & FUNCTION_FLAGS_HAS_REST_PATTERN_OR_DEFAULT) !== 0;
    if (holds) {
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        const all = this.symbol(symbol).decls;
        const withFunction = this.runtime.tables!.declarations.parametersWithFunctionOfBody;
        holds =
          (flags & FUNCTION_FLAGS_HAS_PARAMETER_EXPRESSIONS) === FUNCTION_FLAGS_HAS_PARAMETER_EXPRESSIONS ||
          (!hasBit(withFunction.all(), symbol) && all.every(x => x.kind === DeclKind.Param));
      } else {
        holds = (flags & FUNCTION_FLAGS_HAS_ARGUMENTS_VARIABLE) !== FUNCTION_FLAGS_HAS_ARGUMENTS_VARIABLE;
      }
    }
    return holds;
  }

  variableKind(hir: Pinned<FileInInArena>, declaration: VarDeclId): VarKind {
    const written = hir.varDecls[declaration].kind;
    const statement = this.varStmt.room[declaration];
    const isHoisted =
      this.runtime.tables!.hoistsTopLevelVariables &&
      (written === VarKind.Let || written === VarKind.Const) &&
      this.parentOfStmt(statement).kind === ParentKind.File;
    if (isHoisted) return VarKind.Var;
    return written;
  }

  runtimeParentScope(hir: Pinned<FileInInArena>, scope: ScopeId): ScopeId {
    const kind = this.scopes.room[scope].kind;
    if (kind.kind !== ScopeKindTag.ClassDecorators) return this.scopes.room[scope].parent;
    const class_ = kind.value;
    const aroundClass = this.scopes.room[this.classScope.room[class_]].parent;
    if (this.classOwner.room[class_].kind === ClassOwnerKind.Expr && atomIsSome(hir.classes[class_].name))
      return this.scopes.room[aroundClass].parent;
    return aroundClass;
  }

  constructorOfFieldValue(hir: Pinned<FileInInArena>, scope: ScopeId): FnId | null {
    const kind = this.scopes.room[scope].kind;
    if (kind.kind !== ScopeKindTag.FieldInitializer) return null;
    const field = kind.value;
    if (!fileInHasTypescriptSemantics(hir) || (hir.members[field].flags & FLAGS_STATIC) !== 0) return null;
    const memberClass = this.memberClass(field);
    if (memberClass === null) return null;
    const self = hir.classes[memberClass].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    let constructor_: u32 | null = null;
    for (let i = from; i < end; i++) {
      const member = scopeIdFrom(i);
      if (fileInRuntimeMemberKind(hir, member) === MemberKind.Constructor && hasRuntimeMember(hir, member)) {
        constructor_ = member;
        break;
      }
    }
    if (constructor_ === null) return null;
    return hir.members[constructor_].func;
  }

  memberClass(member: MemberId): ClassId | null {
    "use inline";
    const item = this.memberOwner.room[member];
    if (item.kind === MemberOwnerKind.Class) return item.value;
    return null;
  }

  defaultBinding(ident: ExprId): Binding {
    return bindingFromSymbol(this.symbolOfExpr(ident));
  }

  isDefaultBinding(ident: ExprId, binding: Binding): boolean {
    "use inline";
    const symbol = this.symbolOfExpr(ident);
    switch (binding.kind) {
      case BindingTag.Symbol:
        return binding.value === symbol && symbolIdIsSome(symbol);
      case BindingTag.Free:
        return symbolIdIsNone(symbol);
      case BindingTag.Arguments:
      case BindingTag.CommonJs:
        return false;
    }
  }

  declaredPatternSymbol(pattern: PatId): SymbolId {
    const declared = this.runtime.tables!.declarations.declaredSymbols;
    return findSymbol(declared.all(), { kind: DeclKind.Var, value: pattern }, declCmp) ?? this.fileBinding(this.patSymbol.room[pattern]);
  }

  fileBinding(declared: SymbolId): SymbolId {
    "use inline";
    if (symbolIdIsNone(declared) || (this.symbolFlags(declared) & SYM_FLAGS_EXPORT_VALUE) === 0) return declared;
    return this.fileBindingOfExportedValue(declared);
  }

  /** The symbol under which the value of a local is exported. A type of the same name that conflicts with the value may have replaced the local's `exportSymbol`. */
  exportedValue(local: SymbolId): SymbolId {
    const replaced: SymbolId | null = this.runtime.isComputed()
      ? findSymbol<SymbolId>(this.runtime.tables!.declarations.exportedValues.all(), local, u32Cmp)
      : null;
    return replaced ?? this.exportSymbolOfValueSymbolIfExported(local);
  }

  fileBindingOfExportedValue(declared: SymbolId): SymbolId {
    "use noinline";
    const exported = this.exportedValue(declared);
    if (this.symbol(exported).parent === this.fileSymbol) return exported;
    return declared;
  }

  declaredBindingSymbol(decl: Decl): SymbolId | null {
    const declarations = this.runtime.tables!.declarations;
    switch (decl.kind) {
      case DeclKind.Var: {
        const pattern = decl.value;
        return this.declaredPatternSymbol(pattern);
      }
      case DeclKind.Param: {
        const pattern = decl.value;
        return this.declaredPatternSymbol(pattern);
      }
      case DeclKind.Require: {
        const pattern = decl.value;
        return this.declaredPatternSymbol(pattern);
      }
      case DeclKind.Fn:
      case DeclKind.Class:
      case DeclKind.Enum:
      case DeclKind.Module:
      case DeclKind.ExportExpr:
        return findSymbol<Decl>(declarations.declaredSymbols.all(), decl, declCmp) ?? this.fileBinding(declarationSymbol(this, decl));
      case DeclKind.ImportDefault: {
        const import_ = decl.value;
        return symbolAt(declarations.importDefaultSymbols.all(), import_);
      }
      case DeclKind.ImportNamespace: {
        const import_ = decl.value;
        return symbolAt(declarations.importNamespaceSymbols.all(), import_);
      }
      case DeclKind.ImportSpec: {
        const spec = decl.value;
        return symbolAt(declarations.importSpecSymbols.all(), spec);
      }
      case DeclKind.ImportEquals: {
        const import_ = decl.value;
        return symbolAt(declarations.importEqualsSymbols.all(), import_);
      }
      default:
        return null;
    }
  }

  initializedPatternBinding(name: PatId): Binding {
    const binding = findEntry(this.runtime.tables!.references.initializedBindings.all(), name, u32Cmp);
    if (binding !== null) return binding;
    return bindingFromSymbol(this.declaredPatternSymbol(name));
  }

  static default(): BoundInGrowable {
    return new BoundInGrowable(
      /* block */ true,
      /* ranOutOfStack */ false,
      /* isUnbound */ false,
      /* isBoundInPart */ false,
      /* symbols */ new Vec<GrowingSymbol>(),
      /* scopes */ new Vec<Scope>(),
      /* tables */ new Vec<[u32, u32]>(),
      /* entries */ new Vec<[u32, u32]>(),
      /* largeTables */ HashMapHashMap.default<[TableId, SemaAtom], u32, typeof HashMapHashMap, typeof OfTableIdAndAtomAtom>(
        HashMapHashMap,
        () => HashMapHashMap.default2<[TableId, SemaAtom], u32, typeof OfTableIdAndAtomAtom>(OfTableIdAndAtomAtom),
      ).moved(),
      /* nestedNames */ new Vec<u64>(),
      /* ids */ new Vec<u32>(),
      /* fileSymbol */ symbolIdDefault(),
      /* exportStars */ new Vec<[u32, u32]>(),
      /* ambientModules */ new Vec<[u32, u32, boolean]>(),
      /* patternAmbientModules */ new Vec<[u32, u32]>(),
      /* globalAugmentations */ new Vec<u32>(),
      /* redeclarations */ new Vec<Redeclaration>(),
      /* umdGlobals */ new Vec<[u32, u32]>(),
      /* specifiers */ new Vec<u32>(),
      /* moduleAugmentations */ new Vec<u32>(),
      /* ambientSpecifiers */ new Vec<u32>(),
      /* commonjsIndicator */ null,
      /* moduleExportsProperty */ symbolIdDefault(),
      /* exprSymbol */ new Vec<u32>(),
      /* exprParent */ new Vec<u32>(),
      /* exprFlow */ new Vec<u32>(),
      /* stmtParent */ new Vec<u32>(),
      /* stmtScope */ new Vec<u32>(),
      /* typeScope */ new Vec<u32>(),
      /* typeByAlias */ new Vec<boolean>(),
      /* thisInTypeLiteral */ HashSet.default<TypeNodeId, typeof OfTypeNodeId>(OfTypeNodeId).moved(),
      new Vec<PatParent>(),
      /* patSymbol */ new Vec<u32>(),
      /* propOwner */ new Vec<u32>(),
      /* memberSymbol */ new Vec<u32>(),
      /* propertySymbol */ HashMapHashMap.default<Decl, SymbolId, typeof HashMapHashMap, typeof OfBindDecl>(HashMapHashMap, () =>
        HashMapHashMap.default2<Decl, SymbolId, typeof OfBindDecl>(OfBindDecl),
      ).moved(),
      new Vec<MemberOwner>(),
      /* memberScope */ new Vec<u32>(),
      /* paramFn */ new Vec<u32>(),
      /* typeParamSymbol */ new Vec<u32>(),
      /* typeParamScope */ new Vec<u32>(),
      /* fns */ new Vec<FnInfo>(),
      /* requiresScopeChange */ new Vec<boolean>(),
      /* fnSymbol */ new Vec<u32>(),
      /* classSymbol */ new Vec<u32>(),
      new Vec<ClassOwner>(),
      /* classScope */ new Vec<u32>(),
      /* interfaceSymbol */ new Vec<u32>(),
      /* interfaceScope */ new Vec<u32>(),
      /* interfaceContainsThis */ new Vec<boolean>(),
      /* enumScope */ new Vec<u32>(),
      /* moduleScope */ new Vec<u32>(),
      /* aliasSymbol */ new Vec<u32>(),
      /* aliasScope */ new Vec<u32>(),
      /* enumSymbol */ new Vec<u32>(),
      /* enumMemberSymbol */ new Vec<u32>(),
      /* enumMemberOwner */ new Vec<u32>(),
      /* moduleSymbol */ new Vec<u32>(),
      new Vec<ModuleInstanceState>(),
      /* varStmt */ new Vec<u32>(),
      /* assignments */ new Vec<[u32, u32]>(),
      /* typeQueryOperands */ new Vec<u32>(),
      /* assignmentPatterns */ new Vec<u32>(),
      /* listsAssignmentPatterns */ false,
      /* uncheckedExprs */ new Vec<u32>(),
      /* uncheckedTypes */ new Vec<u32>(),
      /* inferPositions */ new Vec<[u32, InferPosition]>(),
      /* expandoDeclarations */ new Vec<u32>(),
      /* computedSymbols */ new Vec<[u32, u32]>(),
      /* caseStmt */ new Vec<u32>(),
      /* stmtFlow */ new Vec<u32>(),
      /* caseFallthrough */ new Vec<u32>(),
      /* hoistedVars */ new Vec<[u32, u32]>(),
      /* rejectedDecorators */ new Vec<u32>(),
      /* unusedLabels */ new Vec<u32>(),
      /* importScope */ new Vec<u32>(),
      /* importEqualsScope */ new Vec<u32>(),
      /* exportScope */ new Vec<u32>(),
      /* exprScope */ HashMapHashMap.default<ExprId, ScopeId, typeof HashMapHashMap, typeof OfExprId>(HashMapHashMap, () =>
        HashMapHashMap.default2<ExprId, ScopeId, typeof OfExprId>(OfExprId),
      ).moved(),
      /* privateClass */ HashMapHashMap.default<ExprId, ClassId, typeof HashMapHashMap, typeof OfExprId>(HashMapHashMap, () =>
        HashMapHashMap.default2<ExprId, ClassId, typeof OfExprId>(OfExprId),
      ).moved(),
      /* privateNamesOutsideClassBodies */ new Vec<[Decl, u32]>(),
      /* classesOfPrivateNames */ new Vec<u32>(),
      /* freeIdents */ new Vec<[u32, u32]>(),
      /* aliasIdents */ new Vec<[u32, u32]>(),
      /* argumentsObjects */ new Vec<u32>(),
      /* identifiersInParameters */ new Vec<[u32, u32]>(),
      /* jsdocParamErrors */ new Vec<u32>(),
      /* namesResolvedForArguments */ new Vec<[u32, u32, u32]>(),
      new Vec<Flow>(),
      /* flowEdges */ new Vec<u32>(),
      /* flowShared */ new Vec<u64>(),
      /* flowDepth */ 0,
      /* hasLoopTypesThatDependOnOrder */ false,
      /* exprKinds */ new Buf(),
      /* exprKindCounts */ new Vec<u32>(),
      /* kindCounts */ new Vec<u32>(),
      RuntimeBindingsIn.default(),
    );
  }

  /** `GetCombinedModifierFlags` */
  modifierFlags(f: Pinned<FileInInArena>, decl: Decl): Flags {
    switch (decl.kind) {
      case DeclKind.Var: {
        let pat: PatId = decl.value;
        for (;;) {
          const item = this.patParent.room[pat];
          if (item.kind === PatParentKind.Prop || item.kind === PatParentKind.Elem) {
            pat = item.first;
          } else {
            if (item.kind === PatParentKind.Var) {
              const d = item.value;
              return f.varDecls[d].flags;
            }
            return 0;
          }
        }
        break;
      }
      case DeclKind.Fn: {
        const it = decl.value;
        return f.fns[it].flags;
      }
      case DeclKind.Class: {
        const it = decl.value;
        return f.classes[it].flags;
      }
      case DeclKind.Interface: {
        const it = decl.value;
        return f.interfaces[it].flags;
      }
      case DeclKind.Alias: {
        const it = decl.value;
        return f.aliases[it].flags;
      }
      case DeclKind.Enum: {
        const it = decl.value;
        const list = f.enums;
        return (list !== null ? list.all() : [])[it].flags;
      }
      case DeclKind.Module: {
        const it = decl.value;
        const list = f.modules;
        return (list !== null ? list.all() : [])[it].flags;
      }
      case DeclKind.ImportEquals: {
        const it = decl.value;
        const list = f.importEquals;
        return (list !== null ? list.all() : [])[it].flags;
      }
      default:
        return 0;
    }
  }

  /** Whether the declaration is an enum or a namespace that makes an object, or adds to one, when it runs. */
  makesContainerObject(f: Pinned<FileInInArena>, decl: Decl): boolean {
    if (decl.kind === DeclKind.Enum) {
      const it = decl.value;
      const list = f.enums;
      return ((list !== null ? list.all() : [])[it].flags & FLAGS_AMBIENT) >>> 0 !== FLAGS_AMBIENT;
    }
    if (decl.kind === DeclKind.Module) return this.makesNamespaceObject(f, decl.value);
    return false;
  }

  /** Whether the declaration makes the object of a namespace, or adds to it, when it runs. */
  makesNamespaceObject(f: Pinned<FileInInArena>, m: ModuleId): boolean {
    const list = f.modules;
    const moduleName = (list !== null ? list.all() : [])[m].name;
    return (
      moduleName.kind === ModuleNameKind.Ident &&
      !(f.modules !== null ? f.modules.all() : [])[m].isErased &&
      this.moduleInstanceState.room[m] !== ModuleInstanceState.NonInstantiated
    );
  }

  symbol(id: SymbolId): BindSymbol {
    "use inline";
    const symbol = vecGet(this.symbols, id);
    return symbol!;
  }

  symbolFlags(id: SymbolId): SymFlags {
    "use inline";
    const flags = vecFlags(this.symbols, id);
    return flags!;
  }

  /** Returns the parent of `e`, or `Parent.None` if `e` isn't an expression of this file. */
  parentOfExpr(e: ExprId): Parent {
    "use inline";
    const parent = e < this.exprParent.length ? this.exprParent.room[e] : null;
    return packedParentGet(parent ?? 0);
  }

  /** Returns the parent of `s`, or `Parent.None` if `s` isn't a statement of this file. */
  parentOfStmt(s: StmtId): Parent {
    "use inline";
    const parent = s < this.stmtParent.length ? this.stmtParent.room[s] : null;
    return packedParentGet(parent ?? 0);
  }

  /** Returns `exprSymbol` for `e`, or `NONE` if `e` isn't an expression of this file. */
  symbolOfExpr(e: ExprId): SymbolId {
    return vecIdAt<ScopeId>(this.exprSymbol, e) ?? 0;
  }

  /** Returns the scope that encloses `s`, or `NONE` if `s` isn't a statement of this file. */
  scopeOfStmt(s: StmtId): ScopeId {
    return vecIdAt<ScopeId>(this.stmtScope, s) ?? 0;
  }

  /**
   * The nearest scope that isn't just a block. It's the binder's `container` when `scope` is its
   * `blockScopeContainer`.
   */
  containerScope(scope: ScopeId): ScopeId {
    for (;;) {
      const s = this.scopes.room[scope];
      const kind = s.kind;
      let isContainer: boolean;
      switch (kind.kind) {
        case ScopeKindTag.File:
        case ScopeKindTag.Module:
        case ScopeKindTag.Fn:
        case ScopeKindTag.Class:
        case ScopeKindTag.Interface:
        case ScopeKindTag.Enum:
          isContainer = true;
          break;
        default:
          isContainer = false;
      }
      if (isContainer || scopeIdIsNone(s.parent)) return scope;
      scope = s.parent;
    }
  }

  /**
   * `GetAssignmentTarget`: returns the node that assigns to `e`, if `e` is its target or part of
   * a pattern that's its target.
   */
  getAssignmentTarget(hir: Pinned<FileInInArena>, e: ExprId): AssignmentTarget | null {
    "use inline";
    return this.assignmentTarget(hir, e, true);
  }

  /**
   * True if the assignment `e` is how `{ name = value }` is stored: a
   * `ShorthandPropertyAssignment` with an `ObjectAssignmentInitializer`.
   */
  isShorthandPropertyAssignment(hir: Pinned<FileInInArena>, e: ExprId): boolean {
    "use inline";
    const parentOfExpr = this.parentOfExpr(e);
    if (parentOfExpr.kind === ParentKind.Prop) {
      const p = parentOfExpr.value;
      if (hir.props[p].kind === PropKind.Shorthand) return true;
    }
    return false;
  }

  /**
   * `GetAssignmentTarget` and `accessKind` walk up the parents the same way, except that the
   * latter looks through neither `!` nor `...`.
   */
  assignmentTarget(hir: Pinned<FileInInArena>, e: ExprId, seesThroughSpread: boolean): AssignmentTarget | null {
    "use inline";
    const assignmentTargetOrPatternAround = this.assignmentTargetOrPatternAround(hir, e, seesThroughSpread);
    if (assignmentTargetOrPatternAround.kind === ControlFlowKind.Continue) {
      const pattern = assignmentTargetOrPatternAround.value;
      return this.assignmentTargetOfPattern(hir, pattern, seesThroughSpread);
    }
    const target = assignmentTargetOrPatternAround.value;
    return target;
  }

  assignmentTargetOfPattern(hir: Pinned<FileInInArena>, e: ExprId, seesThroughSpread: boolean): AssignmentTarget | null {
    "use noinline";
    // Most walks end within a few steps.
    let steps: u32 = 1;
    for (;;) {
      const assignmentTargetOrPatternAround = this.assignmentTargetOrPatternAround(hir, e, seesThroughSpread);
      if (assignmentTargetOrPatternAround.kind === ControlFlowKind.Continue) {
        e = assignmentTargetOrPatternAround.value;
      } else {
        const target = assignmentTargetOrPatternAround.value;
        return target;
      }
      steps = (steps + 1) >>> 0;
      // FOR SPEED: a value that lies n literals deep would climb out of all n of them to learn that the outermost isn't
      // assigned to.
      if (steps > STEPS_WITHOUT_LOOKUP && this.listsAssignmentPatterns) {
        const kind = hir.exprs[e].kind;
        if (kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array) {
          if (searchBy(this.assignmentPatterns.all(), x => u32Cmp(x, e)) instanceof ThrownUsize) return null;
        }
      }
    }
  }

  assignmentTargetOrPatternAround(
    hir: Pinned<FileInInArena>,
    e: ExprId,
    seesThroughSpread: boolean,
  ): ControlFlow<AssignmentTarget | null, ExprId> {
    const parentOfExpr = this.parentOfExpr(e);
    let assignmentTarget: AssignmentTarget | null;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        if (exprIdIsSome(parent)) {
          const kind = hir.exprs[parent].kind;
          switch (kind.kind) {
            case ExprKindTag.Assign: {
              if (kind.target !== e) {
                assignmentTarget = null;
                break;
              }
              if (this.isShorthandPropertyAssignment(hir, parent)) {
                // `{ name = value }` is a `ShorthandPropertyAssignment`.
                return { kind: ControlFlowKind.Continue, value: parent };
              }
              const op = kind.op !== 255 ? (kind.op as BinOp) : null;
              assignmentTarget = { kind: AssignmentTargetKind.Assign, value: op ?? 255 };
              break;
            }
            case ExprKindTag.Unary:
              if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
                assignmentTarget = { kind: AssignmentTargetKind.Unary };
                break;
              }
              assignmentTarget = null;
              break;
            case ExprKindTag.Array:
              return { kind: ControlFlowKind.Continue, value: parent };
            case ExprKindTag.Spread:
            case ExprKindTag.NonNull:
              if (seesThroughSpread) return { kind: ControlFlowKind.Continue, value: parent };
              assignmentTarget = null;
              break;
            default:
              assignmentTarget = null;
          }
          break;
        }
        assignmentTarget = null;
        break;
      }
      case ParentKind.Prop: {
        const p = parentOfExpr.value;
        // The value of `name: value` and of `...value`, and the assignment that
        // `{ name = value }` is stored as.
        const owner = this.propOwner.room[p];
        const holds = exprIdIsNone(owner) || hir.exprs[owner].kind.kind !== ExprKindTag.Object;
        const holds2 =
          holds ||
          (hir.props[p].kind === PropKind.Spread && !seesThroughSpread) ||
          holdsFor(hir.props[p].kind, kind => !(kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Spread));
        if (holds2) assignmentTarget = null;
        else return { kind: ControlFlowKind.Continue, value: owner };
        break;
      }
      case ParentKind.Stmt: {
        const s = parentOfExpr.value;
        if (stmtIdIsSome(s)) {
          assignmentTarget = targetOfForInOrOf(hir, this.parentOfStmt(s), s);
          break;
        }
        assignmentTarget = null;
        break;
      }
      default:
        assignmentTarget = null;
    }
    return { kind: ControlFlowKind.Break, value: assignmentTarget };
  }

  /**
   * `IsVariableDeclarationInitializedToRequire` for the variable declaration or the binding
   * element whose name is `pat`. Returns the module. For a binding element (in an object or
   * array pattern, with or without `...`), also returns the export that
   * `getExternalModuleMember` looks up. That's the text of `PropertyNameOrName()`, or `NONE` if
   * it's neither an identifier nor a string literal.
   */
  requiredBy(hir: Pinned<FileInInArena>, pat: PatId): [SemaAtom, SemaAtom | null] | null {
    if (!hir.isJs) return null;
    const item = this.patParent.room[pat];
    let pattern: u32;
    let propertyName: PatProp | null;
    switch (item.kind) {
      case PatParentKind.Var: {
        const moduleRequired = moduleRequiredBy(hir, item.value);
        if (moduleRequired === null) return null;
        return [moduleRequired, null];
      }
      case PatParentKind.Prop: {
        const { first: pattern2, second: p } = item;
        pattern = pattern2;
        propertyName = hir.patProps[p];
        break;
      }
      case PatParentKind.Elem:
        pattern = item.first;
        propertyName = null;
        break;
      case PatParentKind.Param:
      case PatParentKind.None:
        return null;
    }
    const item2 = this.patParent.room[pattern];
    if (item2.kind !== PatParentKind.Var) return null;
    const d = item2.value;
    const name = propertyNameOrName(hir, pat, propertyName);
    const moduleRequired = moduleRequiredBy(hir, d);
    if (moduleRequired === null) return null;
    return [moduleRequired, name];
  }

  /** `getExportSymbolOfValueSymbolIfExported`, before `getMergedSymbol`. */
  exportSymbolOfValueSymbolIfExported(symbol: SymbolId): SymbolId {
    "use inline";
    if ((this.symbolFlags(symbol) & SYM_FLAGS_EXPORT_VALUE) === 0) return symbol;
    return symbolIdSome(this.symbol(symbol).exportSymbol) ?? symbol;
  }

  /** The table's entries, in symbol creation order. */
  table(table: TableId): Lasting<[SemaAtom, SymbolId][]> {
    "use inline";
    if (tableIdIsNone(table)) return [];
    const [start, len] = this.tables.room[table];
    return subarray(this.entries.room, start, (start + len) >>> 0);
  }

  entriesToScan(table: TableId): Lasting<[SemaAtom, SymbolId][]> | null {
    "use inline";
    if (tableIdIsNone(table)) return [];
    const [start, len] = this.tables.room[table];
    return len <= 8 ? subarray(this.entries.room, start, (start + len) >>> 0) : null;
  }

  /**
   * `NameResolver.Resolve`: `IsSourceFile(location) || IsModuleDeclaration(location) &&
   * location.Flags&NodeFlagsAmbient != 0 && !IsGlobalScopeAugmentation(location)`, where `scope`
   * is that of `location`.
   */
  isExternalModule(hir: Pinned<FileInInArena>, scope: ScopeId): boolean {
    const kind = this.scopes.room[scope].kind;
    if (kind.kind === ScopeKindTag.File) return true;
    if (kind.kind === ScopeKindTag.Module) {
      const m = kind.value;
      const enclosingScopes = pinned(
        new Successors<ScopeId>(scope, given => (scopeIdIsSome(this.scopes.room[given].parent) ? this.scopes.room[given].parent : null)),
      );
      const list = hir.modules;
      const moduleName = (list !== null ? list.all() : [])[m].name;
      if (moduleName.kind === ModuleNameKind.Global) return false;
      if (hir.kind === FileKind.Declaration) return true;
      let found: boolean = false;
      for (let at: ScopeId | null = enclosingScopes.iteratorNext(); at !== null; at = enclosingScopes.iteratorNext()) {
        const kind = this.scopes.room[at].kind;
        if (kind.kind === ScopeKindTag.Module) {
          const it = kind.value;
          const list = hir.modules;
          if (((list !== null ? list.all() : [])[it].flags & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT) {
            found = true;
            break;
          }
        }
      }
      return found;
    }
    return false;
  }

  /** `NameResolver.Resolve`: true if `func` has its own `arguments`. */
  hasArguments(hir: Pinned<FileInInArena>, func: FnId): boolean {
    switch (hir.fns[func].kind) {
      case FnKind.Decl:
      case FnKind.Expr:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor:
        return true;
      case FnKind.Method: {
        // A method of a class or an object literal, not a method signature.
        const owner = this.fns.room[func].owner;
        let holds: boolean = false;
        if (owner.kind === FnOwnerKind.Member) {
          const m = owner.value;
          const item = this.memberOwner.room[m];
          if (item.kind === MemberOwnerKind.Interface || item.kind === MemberOwnerKind.TypeLiteral) holds = true;
        }
        return !holds;
      }
      default:
        return false;
    }
  }

  /**
   * `NameResolver.Resolve`'s restrictions on the locals of a function and of a conditional type.
   * Returns true if a local with `flags` is visible to a lookup for `meaning` that has just left
   * a scope of kind `from`.
   */
  isVisibleFrom(from: ScopeKind, flags: SymFlags, meaning: SymFlags): boolean {
    // Among the members of a class or an interface only the type parameters are in scope, as
    // types: `class C<T> { T = 1 }`.
    if ((flags & SYM_FLAGS_TYPE_PARAMETER) !== 0 && (meaning & SYM_FLAGS_TYPE) === 0) return false;
    if (!(from.kind === ScopeKindTag.TypeParamList || from.kind === ScopeKindTag.Param || from.kind === ScopeKindTag.ReturnType)) {
      if (from.kind === ScopeKindTag.Extends) return false;
      return true;
    }
    let f: FnId;
    // The `infer` type parameters of a conditional type are visible only from its true
    // branch.
    f = from.value;
    let seen: boolean = true;
    // Type parameters are the only types visible outside the body.
    if ((meaning & flags & SYM_FLAGS_TYPE) !== 0) seen = (flags & SYM_FLAGS_TYPE_PARAMETER) !== 0;
    if ((meaning & flags & SYM_FLAGS_VARIABLE) !== 0) {
      // A parameter redeclared by a `var` still counts as a parameter.
      const inBody = (flags & SYM_FLAGS_PARAMETER) === 0;
      // `useOuterVariableScopeInParameter`
      if (from.kind === ScopeKindTag.Param && inBody && !this.requiresScopeChange.room[f]) {
        seen = false;
      } else if ((flags & SYM_FLAGS_FUNCTION_SCOPED_VARIABLE) !== 0) {
        seen = from.kind === ScopeKindTag.Param || (from.kind === ScopeKindTag.ReturnType && !inBody);
      }
    }
    return seen;
  }

  /** Resets it to `BoundBuilder::default()`, except that the lists keep their capacity. */
  clear(): void {
    // Destructures every field so that a newly added one can't be forgotten.
    const {
      symbols,
      scopes,
      tables,
      entries,
      largeTables,
      nestedNames,
      ids,
      exportStars,
      ambientModules,
      patternAmbientModules,
      globalAugmentations,
      redeclarations,
      umdGlobals,
      specifiers,
      moduleAugmentations,
      ambientSpecifiers,
      exprSymbol,
      exprParent,
      exprFlow,
      stmtParent,
      stmtScope,
      typeScope,
      typeByAlias,
      thisInTypeLiteral,
      patParent,
      patSymbol,
      propOwner,
      memberSymbol,
      propertySymbol,
      memberOwner,
      memberScope,
      paramFn,
      typeParamSymbol,
      typeParamScope,
      fns,
      requiresScopeChange,
      fnSymbol,
      classSymbol,
      classOwner,
      classScope,
      interfaceSymbol,
      interfaceScope,
      interfaceContainsThis,
      enumScope,
      moduleScope,
      aliasSymbol,
      aliasScope,
      enumSymbol,
      enumMemberSymbol,
      enumMemberOwner,
      moduleSymbol,
      moduleInstanceState,
      varStmt,
      assignments,
      typeQueryOperands,
      assignmentPatterns,
      uncheckedExprs,
      uncheckedTypes,
      inferPositions,
      expandoDeclarations,
      computedSymbols,
      caseStmt,
      stmtFlow,
      caseFallthrough,
      hoistedVars,
      rejectedDecorators,
      unusedLabels,
      importScope,
      importEqualsScope,
      exportScope,
      exprScope,
      privateClass,
      privateNamesOutsideClassBodies,
      classesOfPrivateNames,
      freeIdents,
      aliasIdents,
      argumentsObjects,
      identifiersInParameters,
      jsdocParamErrors,
      namesResolvedForArguments,
      flow,
      flowEdges,
      flowShared,
      exprKinds,
      exprKindCounts,
      kindCounts,
      runtime,
    } = this;
    this.ranOutOfStack = false;
    this.isUnbound = false;
    this.isBoundInPart = false;
    symbols.length = 0;
    scopes.length = 0;
    tables.length = 0;
    entries.length = 0;
    largeTables.clear();
    nestedNames.length = 0;
    ids.length = 0;
    this.fileSymbol = symbolIdDefault();
    exportStars.length = 0;
    ambientModules.length = 0;
    patternAmbientModules.length = 0;
    globalAugmentations.length = 0;
    redeclarations.length = 0;
    umdGlobals.length = 0;
    specifiers.length = 0;
    moduleAugmentations.length = 0;
    ambientSpecifiers.length = 0;
    this.commonjsIndicator = null;
    this.moduleExportsProperty = symbolIdDefault();
    exprSymbol.length = 0;
    exprParent.length = 0;
    exprFlow.length = 0;
    stmtParent.length = 0;
    stmtScope.length = 0;
    typeScope.length = 0;
    typeByAlias.length = 0;
    thisInTypeLiteral.places.clear();
    thisInTypeLiteral.all.length = 0;
    patParent.length = 0;
    patSymbol.length = 0;
    propOwner.length = 0;
    memberSymbol.length = 0;
    propertySymbol.clear();
    memberOwner.length = 0;
    memberScope.length = 0;
    paramFn.length = 0;
    typeParamSymbol.length = 0;
    typeParamScope.length = 0;
    fns.length = 0;
    requiresScopeChange.length = 0;
    fnSymbol.length = 0;
    classSymbol.length = 0;
    classOwner.length = 0;
    classScope.length = 0;
    interfaceSymbol.length = 0;
    interfaceScope.length = 0;
    interfaceContainsThis.length = 0;
    enumScope.length = 0;
    moduleScope.length = 0;
    aliasSymbol.length = 0;
    aliasScope.length = 0;
    enumSymbol.length = 0;
    enumMemberSymbol.length = 0;
    enumMemberOwner.length = 0;
    moduleSymbol.length = 0;
    moduleInstanceState.length = 0;
    varStmt.length = 0;
    assignments.length = 0;
    typeQueryOperands.length = 0;
    assignmentPatterns.length = 0;
    this.listsAssignmentPatterns = false;
    uncheckedExprs.length = 0;
    uncheckedTypes.length = 0;
    inferPositions.length = 0;
    expandoDeclarations.length = 0;
    computedSymbols.length = 0;
    caseStmt.length = 0;
    stmtFlow.length = 0;
    caseFallthrough.length = 0;
    hoistedVars.length = 0;
    rejectedDecorators.length = 0;
    unusedLabels.length = 0;
    importScope.length = 0;
    importEqualsScope.length = 0;
    exportScope.length = 0;
    exprScope.clear();
    privateClass.clear();
    privateNamesOutsideClassBodies.length = 0;
    classesOfPrivateNames.length = 0;
    freeIdents.length = 0;
    aliasIdents.length = 0;
    argumentsObjects.length = 0;
    identifiersInParameters.length = 0;
    jsdocParamErrors.length = 0;
    namesResolvedForArguments.length = 0;
    flow.length = 0;
    flowEdges.length = 0;
    flowShared.length = 0;
    this.flowDepth = 0;
    this.hasLoopTypesThatDependOnOrder = false;
    exprKinds.length = 0;
    exprKindCounts.length = 0;
    kindCounts.length = 0;
    runtime.clear();
  }

  /**
   * Moves the side tables into `arena`, with every list at its final size. Leaves `self` empty,
   * and the lists that are long in most files keep their capacity.
   */
  moveToArena(): Pinned<BoundInInArena> {
    const block = pinned(ListBlock.default());
    const on = shelves();
    const { ranOutOfStack: x, isUnbound: x2, isBoundInPart: x3 } = this;
    const exact = pinned(SYMBOLS_of(this.symbols.all()));
    this.symbols.length = 0;
    const scopes = block.take(on.scopes, this.scopes);
    const tables = block.take(on.pairs, this.tables);
    const entries = block.take(on.entries, this.entries);
    const largeTables: FixedMap = { kind: FixedMapKind.Arena, value: mapToArena(this.largeTables) };
    const nestedNames = block.take(on.longs, this.nestedNames);
    const ids = block.take(on.words, this.ids);
    const fileSymbol = this.fileSymbol;
    const exportStars = fewToArena(this.exportStars);
    const ambientModules = fewToArena(this.ambientModules);
    const patternAmbientModules = fewToArena(this.patternAmbientModules);
    const globalAugmentations = fewToArena(this.globalAugmentations);
    const redeclarations = fewToArena(this.redeclarations);
    const umdGlobals = fewToArena(this.umdGlobals);
    const specifiers = block.take(on.words, this.specifiers);
    const moduleAugmentations = fewToArena(this.moduleAugmentations);
    const ambientSpecifiers = fewToArena(this.ambientSpecifiers);
    const commonjsIndicator = this.commonjsIndicator;
    const moduleExportsProperty = this.moduleExportsProperty;
    const movedIntoSymbolId = pinned(Narrow.movedInto(block, on, this.exprSymbol));
    const exprParent = block.adopt(this.exprParent);
    const movedIntoFlowId = pinned(Narrow.movedInto(block, on, this.exprFlow));
    const stmtParent = block.adopt(this.stmtParent);
    const movedInto = pinned(Narrow.movedInto(block, on, this.stmtScope));
    const typeScope = block.adopt(this.typeScope);
    const typeByAlias = block.adopt(this.typeByAlias);
    const all: Pinned<Vec<[TypeNodeId, true]>> = new Vec<[u32, true]>();
    for (const node of this.thisInTypeLiteral.all.all()) all.push([node, true]);
    this.thisInTypeLiteral.places.clear();
    this.thisInTypeLiteral.all.length = 0;
    const thisInTypeLiteral = arenaFewMapSortedIn(all.all(), u32Cmp);
    const patParent = block.adopt(this.patParent);
    const patSymbol = block.adopt(this.patSymbol);
    const propOwner = block.adopt(this.propOwner);
    const memberSymbol = block.adopt(this.memberSymbol);
    const propertySymbol = fewMapToArena(this.propertySymbol);
    const memberOwner = block.adopt(this.memberOwner);
    const memberScope = block.adopt(this.memberScope);
    const paramFn = block.adopt(this.paramFn);
    const typeParamSymbol = block.adopt(this.typeParamSymbol);
    const typeParamScope = block.adopt(this.typeParamScope);
    const fns = block.adopt(this.fns);
    const requiresScopeChange = block.adopt(this.requiresScopeChange);
    const fnSymbol = block.adopt(this.fnSymbol);
    const classSymbol = block.adopt(this.classSymbol);
    const classOwner = block.adopt(this.classOwner);
    const classScope = block.adopt(this.classScope);
    const interfaceSymbol = block.adopt(this.interfaceSymbol);
    const interfaceScope = block.adopt(this.interfaceScope);
    const interfaceContainsThis = block.adopt(this.interfaceContainsThis);
    const enumScope = fewToArena(this.enumScope);
    const moduleScope = fewToArena(this.moduleScope);
    const aliasSymbol = block.adopt(this.aliasSymbol);
    const aliasScope = block.adopt(this.aliasScope);
    const enumSymbol = fewToArena(this.enumSymbol);
    const enumMemberSymbol = fewToArena(this.enumMemberSymbol);
    const enumMemberOwner = fewToArena(this.enumMemberOwner);
    const moduleSymbol = fewToArena(this.moduleSymbol);
    const moduleInstanceState = fewToArena(this.moduleInstanceState);
    const varStmt = block.adopt(this.varStmt);
    const assignments = block.take(on.pairs, this.assignments);
    const typeQueryOperands = fewToArena(this.typeQueryOperands);
    const assignmentPatterns = fewToArena(this.assignmentPatterns);
    const listsAssignmentPatterns = this.listsAssignmentPatterns;
    const uncheckedExprs = fewToArena(this.uncheckedExprs);
    const uncheckedTypes = fewToArena(this.uncheckedTypes);
    const inferPositions = fewToArena(this.inferPositions);
    const expandoDeclarations = fewToArena(this.expandoDeclarations);
    const computedSymbols = fewToArena(this.computedSymbols);
    const caseStmt = block.adopt(this.caseStmt);
    const intoFlowId = pinned(Narrow.movedInto(block, on, this.stmtFlow));
    const caseFallthrough = block.adopt(this.caseFallthrough);
    const hoistedVars = fewToArena(this.hoistedVars);
    const rejectedDecorators = fewToArena(this.rejectedDecorators);
    const unusedLabels = fewToArena(this.unusedLabels);
    const importScope = block.adopt(this.importScope);
    const importEqualsScope = fewToArena(this.importEqualsScope);
    const exportScope = block.adopt(this.exportScope);
    const exprScope = fewMapToArena(this.exprScope);
    const privateClass = fewMapToArena(this.privateClass);
    const privateNamesOutsideClassBodies = fewToArena(this.privateNamesOutsideClassBodies);
    const classesOfPrivateNames = fewToArena(this.classesOfPrivateNames);
    const freeIdents = block.take(on.pairs, this.freeIdents);
    const aliasIdents = block.take(on.pairs, this.aliasIdents);
    const argumentsObjects = fewToArena(this.argumentsObjects);
    const identifiersInParameters = fewToArena(this.identifiersInParameters);
    const jsdocParamErrors = fewToArena(this.jsdocParamErrors);
    const bound = pinned(
      new BoundInInArena(
        ListBlock.default(),
        /* ranOutOfStack */ x,
        /* isUnbound */ x2,
        /* isBoundInPart */ x3,
        /* symbols */ exact.moved(),
        scopes,
        tables,
        entries,
        largeTables,
        nestedNames,
        ids,
        fileSymbol,
        exportStars,
        ambientModules,
        patternAmbientModules,
        globalAugmentations,
        redeclarations,
        umdGlobals,
        specifiers,
        moduleAugmentations,
        ambientSpecifiers,
        commonjsIndicator,
        moduleExportsProperty,
        /* exprSymbol */ movedIntoSymbolId.moved(),
        exprParent,
        /* exprFlow */ movedIntoFlowId.moved(),
        stmtParent,
        /* stmtScope */ movedInto.moved(),
        typeScope,
        typeByAlias,
        thisInTypeLiteral,
        patParent,
        patSymbol,
        propOwner,
        memberSymbol,
        propertySymbol,
        memberOwner,
        memberScope,
        paramFn,
        typeParamSymbol,
        typeParamScope,
        fns,
        requiresScopeChange,
        fnSymbol,
        classSymbol,
        classOwner,
        classScope,
        interfaceSymbol,
        interfaceScope,
        interfaceContainsThis,
        enumScope,
        moduleScope,
        aliasSymbol,
        aliasScope,
        enumSymbol,
        enumMemberSymbol,
        enumMemberOwner,
        moduleSymbol,
        moduleInstanceState,
        varStmt,
        assignments,
        typeQueryOperands,
        assignmentPatterns,
        listsAssignmentPatterns,
        uncheckedExprs,
        uncheckedTypes,
        inferPositions,
        expandoDeclarations,
        computedSymbols,
        caseStmt,
        /* stmtFlow */ intoFlowId.moved(),
        caseFallthrough,
        hoistedVars,
        rejectedDecorators,
        unusedLabels,
        importScope,
        importEqualsScope,
        exportScope,
        exprScope,
        privateClass,
        privateNamesOutsideClassBodies,
        classesOfPrivateNames,
        freeIdents,
        aliasIdents,
        argumentsObjects,
        identifiersInParameters,
        jsdocParamErrors,
        /* namesResolvedForArguments */ fewToArena(this.namesResolvedForArguments),
        block.take(on.flows, this.flow),
        block.take(on.flowEdges, this.flowEdges),
        block.take(on.longs, this.flowShared),
        this.flowDepth,
        this.hasLoopTypesThatDependOnOrder,
        block.takeBytes(this.exprKinds),
        block.take(on.words, this.exprKindCounts),
        block.take(on.words, this.kindCounts),
        this.runtime.moveToArena(),
      ),
    );
    bound.block.become(block);
    return bound;
  }
}

/** Side tables parallel to the vectors of a `File`. */
export class BoundInInArena implements Value {
  constructor(
    /** Holds the long lists of side tables that own them. */
    readonly block: Inline<Pinned<ListBlock>>,
    /** The HIR was too deep to bind. No other field is filled in. */
    public ranOutOfStack: boolean,
    /** `Bound.unboundIn` */
    public isUnbound: boolean,
    /** These are the side tables of `Host.readPartSeenByEveryFile`. */
    public isBoundInPart: boolean,
    readonly symbols: Inline<Pinned<Symbols>>,
    public scopes: Lasting<Scope[]>,
    /** Each table is a contiguous range of `entries`, in symbol creation order. */
    public tables: Lasting<[u32, u32][]>,
    public entries: Lasting<[SemaAtom, SymbolId][]>,
    /** The index in `entries` of each name of a table with more than `SCANNED` names. */
    public largeTables: FixedMap,
    /**
     * A Bloom filter with one hash function over the names in the `locals` of the scopes that have
     * no `symbol` and aren't the file scope. Its length in words is a power of two, or zero if
     * those scopes declare nothing. See `scopeToResolveFrom`.
     */
    public nestedNames: Lasting<u64[]>,
    public ids: Lasting<u32[]>,
    /** The file as a module. Its exports are what other files can import. */
    public fileSymbol: SymbolId,
    /**
     * `exportStars.Declarations`: every `export * from spec`, with the module or namespace symbol
     * that contains it.
     */
    public exportStars: Pinned<Vec<[SymbolId, StmtId]>> | null,
    /**
     * `declare module "name"` whose container is the file, or an ambient module at the top level
     * of a script. One entry per symbol, which all declarations of a name in one container share.
     * The flag is set for a local of a file without module syntax, where it declares the module.
     * Any other is merged by `mergeModuleAugmentation` or not at all.
     */
    public ambientModules: Pinned<Vec<[SemaAtom, SymbolId, boolean]>> | null,
    /**
     * `file.PatternAmbientModules`: a module whose name has exactly one `*` and that augments
     * nothing, wherever it is declared. One entry for each declaration.
     */
    public patternAmbientModules: Pinned<Vec<[SemaAtom, SymbolId]>> | null,
    /**
     * `declare global { }` at the top level of a module, or directly inside an ambient module at
     * the top level of a script. The exports of these symbols are global.
     */
    public globalAugmentations: Pinned<Vec<SymbolId>> | null,
    public redeclarations: Pinned<Vec<Redeclaration>> | null,
    /** `export as namespace N` */
    public umdGlobals: Pinned<Vec<[SemaAtom, SymbolId]>> | null,
    /**
     * `file.Imports()`: the module specifiers in the file that are resolved, in order of first
     * occurrence.
     * `collectModuleReferences`
     */
    public specifiers: Lasting<SemaAtom[]>,
    /**
     * `file.ModuleAugmentations`: the names of the modules that a module augments, except those it
     * imports. Resolved after `specifiers`.
     */
    public moduleAugmentations: Pinned<Vec<SemaAtom>> | null,
    /**
     * The specifiers of the import and export statements directly inside the ambient modules a
     * script declares, and the names of the modules augmented there. They're resolved unless
     * relative.
     */
    public ambientSpecifiers: Pinned<Vec<SemaAtom>> | null,
    /** `CommonJSModuleIndicator`: the expression that marks the file as a CommonJS module. */
    public commonjsIndicator: ExprId | null,
    /**
     * `declareCommonJSVariable`: `module.Members["exports"]`, or `NONE` if there's no such
     * `module`.
     */
    public moduleExportsProperty: SymbolId,
    /**
     * `getResolvedSymbol` of an identifier, or `NONE` if nothing in this file declares it. Also
     * `node.Symbol` of a `Decl.Expando` and of an object literal, where `NONE` means it hasn't
     * been created yet. See `symbolOfExpandoInitializer`.
     */
    readonly exprSymbol: Inline<Pinned<Narrow<SymbolId>>>,
    public exprParent: Lasting<PackedParent[]>,
    /**
     * The flow node at a name, a `this`, a `super`, and a narrowable `a.b` or `a[b]`
     * (`isNarrowableReference`).
     * `UNREACHABLE` for everything else.
     */
    readonly exprFlow: Inline<Pinned<Narrow<FlowId>>>,
    public stmtParent: Lasting<PackedParent[]>,
    /** The enclosing scope of a statement. */
    readonly stmtScope: Inline<Pinned<Narrow<ScopeId>>>,
    /** The enclosing scope of a type. */
    public typeScope: Lasting<ScopeId[]>,
    /**
     * `isResolvedByTypeAlias`: between the type node and a type alias there are only nodes that
     * resolve their parts eagerly.
     */
    public typeByAlias: Lasting<boolean[]>,
    /** The `this` types inside a type literal, where they are invalid. `getThisType` */
    public thisInTypeLiteral: Pinned<Vec<[TypeNodeId, true]>> | null,
    /**
     * `null` if the binder didn't reach the node. The parser can leave unreferenced nodes (a
     * construct dropped during error recovery, an annotation in a parenthesized list that isn't an
     * arrow function, `<T>(x)` parsed as a cast). They have no symbol, scope or owner, so a pass
     * over a whole vector has to skip them. The same goes for `memberOwner`, `fns[..].owner` and
     * `typeParamScope`.
     */
    public patParent: Lasting<PatParent[]>,
    public patSymbol: Lasting<SymbolId[]>,
    public propOwner: Lasting<ExprId[]>,
    public memberSymbol: Lasting<SymbolId[]>,
    /**
     * `node.Symbol` for a parameter property and for a member of an object literal that has
     * symbols.
     */
    public propertySymbol: Pinned<Vec<[Decl, SymbolId]>> | null,
    public memberOwner: Lasting<MemberOwner[]>,
    /** The scope that encloses a member's type, function and initializer. */
    public memberScope: Lasting<ScopeId[]>,
    public paramFn: Lasting<FnId[]>,
    public typeParamSymbol: Lasting<SymbolId[]>,
    /** The scope that declares a type parameter (its class, interface, function, alias, ...). */
    public typeParamScope: Lasting<ScopeId[]>,
    public fns: Lasting<FnInfo[]>,
    /**
     * Indexed by function. True if `requiresScopeChange` is true for some parameter, in which case
     * names in its parameters resolve to variables of its body.
     */
    public requiresScopeChange: Lasting<boolean[]>,
    /**
     * `node.Symbol`. For an unnamed function expression and for an arrow function, `NONE` means it
     * hasn't been created yet. See `symbolOfExpandoInitializer`.
     */
    public fnSymbol: Lasting<SymbolId[]>,
    public classSymbol: Lasting<SymbolId[]>,
    public classOwner: Lasting<ClassOwner[]>,
    public classScope: Lasting<ScopeId[]>,
    public interfaceSymbol: Lasting<SymbolId[]>,
    /**
     * The scope that an interface, an enum, a module or a namespace creates. Its enclosing scope
     * is the parent of that scope.
     */
    public interfaceScope: Lasting<ScopeId[]>,
    /** `NodeFlagsContainsThis` of an interface declaration. */
    public interfaceContainsThis: Lasting<boolean[]>,
    public enumScope: Pinned<Vec<ScopeId>> | null,
    public moduleScope: Pinned<Vec<ScopeId>> | null,
    public aliasSymbol: Lasting<SymbolId[]>,
    public aliasScope: Lasting<ScopeId[]>,
    public enumSymbol: Pinned<Vec<SymbolId>> | null,
    public enumMemberSymbol: Pinned<Vec<SymbolId>> | null,
    public enumMemberOwner: Pinned<Vec<EnumId>> | null,
    public moduleSymbol: Pinned<Vec<SymbolId>> | null,
    /** `GetModuleInstanceState`, by `ModuleId`. */
    public moduleInstanceState: Pinned<Vec<ModuleInstanceState>> | null,
    public varStmt: Lasting<StmtId[]>,
    /** The identifiers that are assigned to, keyed by the variable they resolve to. */
    public assignments: Lasting<[SymbolId, ExprId][]>,
    /** The expressions that are (part of) the operand of a `typeof` in a type. Sorted. */
    public typeQueryOperands: Pinned<Vec<ExprId>> | null,
    /**
     * The object and array literals that are the target of an assignment, or part of one: those that
     * `bindAssignmentTargetFlow` goes through. Sorted.
     */
    public assignmentPatterns: Pinned<Vec<ExprId>> | null,
    /** Every expression is bound, so `assignmentPatterns` lacks none. */
    public listsAssignmentPatterns: boolean,
    /**
     * The expressions at or under a node that is in tsgo's AST but that `checkSourceFile` never
     * reaches: an element of an `extends` clause of a class after the first, the `e` of `[e]` in
     * an enum, the `X` of `for (var of X)`. Sorted.
     */
    public uncheckedExprs: Pinned<Vec<ExprId>> | null,
    /** The type nodes under one of those, and the type arguments of a `super` call. Sorted. */
    public uncheckedTypes: Pinned<Vec<TypeNodeId>> | null,
    /**
     * The position of each `infer T` whose position implies a constraint on `T`. Ordered by type
     * parameter.
     */
    public inferPositions: Pinned<Vec<[TypeParamId, InferPosition]>> | null,
    /** The assignments and calls that `bindDeferredExpandoAssignment` gives a symbol. Sorted. */
    public expandoDeclarations: Pinned<Vec<ExprId>> | null,
    /**
     * The symbol of each `this[k] = v` with a dynamic name, and the table that declares it, in
     * binding order. See `computedSymbolInTable`.
     */
    public computedSymbols: Pinned<Vec<[TableId, SymbolId]>> | null,
    public caseStmt: Lasting<StmtId[]>,
    /** The flow node at the start of each statement. */
    readonly stmtFlow: Inline<Pinned<Narrow<FlowId>>>,
    /**
     * The flow node at the end of a `case` that is followed by another, if that end is reachable.
     * `NONE` otherwise.
     */
    public caseFallthrough: Lasting<FlowId[]>,
    /**
     * Each `var` declared in a block, which it's hoisted out of, or directly in a static block,
     * with its enclosing scope.
     */
    public hoistedVars: Pinned<Vec<[PatId, ScopeId]>> | null,
    /** Decorators on nodes that can't be decorated. No further errors are reported inside them. */
    public rejectedDecorators: Pinned<Vec<ExprId>> | null,
    /** The labeled statements that no `break` or `continue` refers to. */
    public unusedLabels: Pinned<Vec<StmtId>> | null,
    public importScope: Lasting<ScopeId[]>,
    public importEqualsScope: Pinned<Vec<ScopeId>> | null,
    public exportScope: Lasting<ScopeId[]>,
    /** The enclosing scope of an expression that doesn't create a scope, for the few that need it. */
    public exprScope: Pinned<Vec<[ExprId, ScopeId]>> | null,
    /**
     * `lookupSymbolForPrivateIdentifierDeclaration`: maps `a.#x`, and the `#x` of `#x in a` (its
     * left operand), to the innermost enclosing class that declares an `#x`. There's no entry if
     * no enclosing class does.
     */
    public privateClass: Pinned<Vec<[ExprId, ClassId]>> | null,
    /**
     * The members of interfaces, type literals and object literals that are named `#x`, each with
     * its `GetContainingClass`. `getDeclarationName` names them like an `#x` of that class.
     */
    public privateNamesOutsideClassBodies: Pinned<Vec<[Decl, ClassId]>> | null,
    /**
     * The classes whose symbols `GetSymbolNameForPrivateIdentifier` passes to `GetSymbolId`,
     * ordered by the first call for each.
     */
    public classesOfPrivateNames: Pinned<Vec<ClassId>> | null,
    /**
     * The identifiers that resolve to nothing declared in the file, each with its enclosing scope:
     * globals, members that another file merges into an enclosing namespace or enum, or errors.
     * Sorted by expression.
     */
    public freeIdents: Lasting<[ExprId, ScopeId][]>,
    /**
     * The identifiers that resolve only to an import or another alias, each with its enclosing
     * scope. It takes the whole program to tell whether the alias is a value. Sorted by
     * expression.
     */
    public aliasIdents: Lasting<[ExprId, ScopeId][]>,
    /** The `arguments` identifiers that refer to the arguments of an enclosing function. Sorted. */
    public argumentsObjects: Pinned<Vec<ExprId>> | null,
    /**
     * The identifiers that have an `associatedDeclarationForContainingInitializerOrBindingName`
     * and aren't `withinDeferredContext`. Each comes with that declaration's name.
     */
    public identifiersInParameters: Pinned<Vec<[ExprId, PatId]>> | null,
    /** `checkUnmatchedJSDocParameters`: the `@param` tags that match no parameter, as start and code. */
    public jsdocParamErrors: Pinned<Vec<u32>> | null,
    /**
     * The identifiers named `arguments` that aren't expressions and that
     * `containsArgumentsReference` passes to `getResolvedSymbol`, unless the result is
     * `argumentsSymbol`. Each comes with its enclosing scope and the result, which is `NONE` if
     * nothing in this file declares it.
     */
    public namesResolvedForArguments: Pinned<Vec<[Node, ScopeId, SymbolId]>> | null,
    public flow: Lasting<Flow[]>,
    public flowEdges: Lasting<FlowId[]>,
    /**
     * `FlowFlagsShared`, one bit per node of `flow`. Set if the node is the antecedent of more
     * than one node.
     */
    public flowShared: Lasting<u64[]>,
    /**
     * Upper bound on how deep `getTypeAtFlowNode` calls can nest in a walk of `flow`. See
     * `canReachFlowDepthLimit`.
     */
    public flowDepth: u32,
    /**
     * TypeScript caches the type of a reference at a loop label, from whichever walk gets there first. A walk that starts
     * after a `finally` block sees fewer antecedents for that block than other walks do. If such a walk can fill the cache,
     * the cached type depends on which reference was checked first. `hasLoopTypesThatDependOnOrder`, the function,
     * lists the ways that can happen.
     */
    public hasLoopTypesThatDependOnOrder: boolean,
    /**
     * Only `bindForLintIn` fills in this field and the ones after it. Otherwise they're
     * empty.
     *
     * For each expression: `2 * ExprTag + 1` if it's a `Dot`, an `Index` or a `Call` whose `Chain`
     * isn't `No`, and `2 * ExprTag` otherwise. `NOT_REACHED` if the binder doesn't reach it
     * (`exprParent` is `Parent.None`) or if it's `ExprKind.Missing`.
     */
    public exprKinds: Bytes,
    /** How many of `exprKinds` are 0, 1, 2 and so on, up to `2 * ExprTag::COUNT`. */
    public exprKindCounts: Lasting<u32[]>,
    /**
     * How many statements, types and patterns there are of each kind, reached or not, and a few
     * other counts. See `kindCounts`. If it isn't empty, every statement has a `stmtParent`
     * and every type has a `typeScope`.
     */
    public kindCounts: Lasting<u32[]>,
    readonly runtime: Inline<Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>>,
  ) {}

  moved(): BoundInInArena {
    return new BoundInInArena(
      this.block.moved(),
      this.ranOutOfStack,
      this.isUnbound,
      this.isBoundInPart,
      this.symbols.moved(),
      this.scopes,
      this.tables,
      this.entries,
      this.largeTables,
      this.nestedNames,
      this.ids,
      this.fileSymbol,
      this.exportStars,
      this.ambientModules,
      this.patternAmbientModules,
      this.globalAugmentations,
      this.redeclarations,
      this.umdGlobals,
      this.specifiers,
      this.moduleAugmentations,
      this.ambientSpecifiers,
      this.commonjsIndicator,
      this.moduleExportsProperty,
      this.exprSymbol.moved(),
      this.exprParent,
      this.exprFlow.moved(),
      this.stmtParent,
      this.stmtScope.moved(),
      this.typeScope,
      this.typeByAlias,
      this.thisInTypeLiteral,
      this.patParent,
      this.patSymbol,
      this.propOwner,
      this.memberSymbol,
      this.propertySymbol,
      this.memberOwner,
      this.memberScope,
      this.paramFn,
      this.typeParamSymbol,
      this.typeParamScope,
      this.fns,
      this.requiresScopeChange,
      this.fnSymbol,
      this.classSymbol,
      this.classOwner,
      this.classScope,
      this.interfaceSymbol,
      this.interfaceScope,
      this.interfaceContainsThis,
      this.enumScope,
      this.moduleScope,
      this.aliasSymbol,
      this.aliasScope,
      this.enumSymbol,
      this.enumMemberSymbol,
      this.enumMemberOwner,
      this.moduleSymbol,
      this.moduleInstanceState,
      this.varStmt,
      this.assignments,
      this.typeQueryOperands,
      this.assignmentPatterns,
      this.listsAssignmentPatterns,
      this.uncheckedExprs,
      this.uncheckedTypes,
      this.inferPositions,
      this.expandoDeclarations,
      this.computedSymbols,
      this.caseStmt,
      this.stmtFlow.moved(),
      this.caseFallthrough,
      this.hoistedVars,
      this.rejectedDecorators,
      this.unusedLabels,
      this.importScope,
      this.importEqualsScope,
      this.exportScope,
      this.exprScope,
      this.privateClass,
      this.privateNamesOutsideClassBodies,
      this.classesOfPrivateNames,
      this.freeIdents,
      this.aliasIdents,
      this.argumentsObjects,
      this.identifiersInParameters,
      this.jsdocParamErrors,
      this.namesResolvedForArguments,
      this.flow,
      this.flowEdges,
      this.flowShared,
      this.flowDepth,
      this.hasLoopTypesThatDependOnOrder,
      this.exprKinds,
      this.exprKindCounts,
      this.kindCounts,
      this.runtime.moved(),
    );
  }

  become(this: Pinned<BoundInInArena>, other: BoundInInArena): void {
    this.block.become(other.block);
    this.ranOutOfStack = other.ranOutOfStack;
    this.isUnbound = other.isUnbound;
    this.isBoundInPart = other.isBoundInPart;
    this.symbols.become(other.symbols);
    this.scopes = other.scopes;
    this.tables = other.tables;
    this.entries = other.entries;
    this.largeTables = other.largeTables;
    this.nestedNames = other.nestedNames;
    this.ids = other.ids;
    this.fileSymbol = other.fileSymbol;
    this.exportStars = other.exportStars;
    this.ambientModules = other.ambientModules;
    this.patternAmbientModules = other.patternAmbientModules;
    this.globalAugmentations = other.globalAugmentations;
    this.redeclarations = other.redeclarations;
    this.umdGlobals = other.umdGlobals;
    this.specifiers = other.specifiers;
    this.moduleAugmentations = other.moduleAugmentations;
    this.ambientSpecifiers = other.ambientSpecifiers;
    this.commonjsIndicator = other.commonjsIndicator;
    this.moduleExportsProperty = other.moduleExportsProperty;
    this.exprSymbol.become(other.exprSymbol);
    this.exprParent = other.exprParent;
    this.exprFlow.become(other.exprFlow);
    this.stmtParent = other.stmtParent;
    this.stmtScope.become(other.stmtScope);
    this.typeScope = other.typeScope;
    this.typeByAlias = other.typeByAlias;
    this.thisInTypeLiteral = other.thisInTypeLiteral;
    this.patParent = other.patParent;
    this.patSymbol = other.patSymbol;
    this.propOwner = other.propOwner;
    this.memberSymbol = other.memberSymbol;
    this.propertySymbol = other.propertySymbol;
    this.memberOwner = other.memberOwner;
    this.memberScope = other.memberScope;
    this.paramFn = other.paramFn;
    this.typeParamSymbol = other.typeParamSymbol;
    this.typeParamScope = other.typeParamScope;
    this.fns = other.fns;
    this.requiresScopeChange = other.requiresScopeChange;
    this.fnSymbol = other.fnSymbol;
    this.classSymbol = other.classSymbol;
    this.classOwner = other.classOwner;
    this.classScope = other.classScope;
    this.interfaceSymbol = other.interfaceSymbol;
    this.interfaceScope = other.interfaceScope;
    this.interfaceContainsThis = other.interfaceContainsThis;
    this.enumScope = other.enumScope;
    this.moduleScope = other.moduleScope;
    this.aliasSymbol = other.aliasSymbol;
    this.aliasScope = other.aliasScope;
    this.enumSymbol = other.enumSymbol;
    this.enumMemberSymbol = other.enumMemberSymbol;
    this.enumMemberOwner = other.enumMemberOwner;
    this.moduleSymbol = other.moduleSymbol;
    this.moduleInstanceState = other.moduleInstanceState;
    this.varStmt = other.varStmt;
    this.assignments = other.assignments;
    this.typeQueryOperands = other.typeQueryOperands;
    this.assignmentPatterns = other.assignmentPatterns;
    this.listsAssignmentPatterns = other.listsAssignmentPatterns;
    this.uncheckedExprs = other.uncheckedExprs;
    this.uncheckedTypes = other.uncheckedTypes;
    this.inferPositions = other.inferPositions;
    this.expandoDeclarations = other.expandoDeclarations;
    this.computedSymbols = other.computedSymbols;
    this.caseStmt = other.caseStmt;
    this.stmtFlow.become(other.stmtFlow);
    this.caseFallthrough = other.caseFallthrough;
    this.hoistedVars = other.hoistedVars;
    this.rejectedDecorators = other.rejectedDecorators;
    this.unusedLabels = other.unusedLabels;
    this.importScope = other.importScope;
    this.importEqualsScope = other.importEqualsScope;
    this.exportScope = other.exportScope;
    this.exprScope = other.exprScope;
    this.privateClass = other.privateClass;
    this.privateNamesOutsideClassBodies = other.privateNamesOutsideClassBodies;
    this.classesOfPrivateNames = other.classesOfPrivateNames;
    this.freeIdents = other.freeIdents;
    this.aliasIdents = other.aliasIdents;
    this.argumentsObjects = other.argumentsObjects;
    this.identifiersInParameters = other.identifiersInParameters;
    this.jsdocParamErrors = other.jsdocParamErrors;
    this.namesResolvedForArguments = other.namesResolvedForArguments;
    this.flow = other.flow;
    this.flowEdges = other.flowEdges;
    this.flowShared = other.flowShared;
    this.flowDepth = other.flowDepth;
    this.hasLoopTypesThatDependOnOrder = other.hasLoopTypesThatDependOnOrder;
    this.exprKinds = other.exprKinds;
    this.exprKindCounts = other.exprKindCounts;
    this.kindCounts = other.kindCounts;
    this.runtime.become(other.runtime);
  }

  swapWith(this: Pinned<BoundInInArena>, other: Pinned<BoundInInArena>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  bindingKind(this: Pinned<BoundInInArena>, symbol: SymbolId): BindingKind {
    "use inline";
    const all = this.runtime.tables!.declarations.bindingKinds;
    const kind = symbol < all.length ? all[symbol] : null;
    return kind ?? BindingKind.NoBinding;
  }

  symbolScope(this: Pinned<BoundInInArena>, symbol: SymbolId): ScopeId {
    "use inline";
    const all = this.runtime.tables!.declarations.symbolScopes;
    const scope = symbol < all.length ? all[symbol] : null;
    return scope ?? SCOPE_ID_NONE;
  }

  ownBindingOfDecoratedClass(this: Pinned<BoundInInArena>, inner: SymbolId): SymbolId | null {
    const ownBindings = this.runtime.tables!.declarations.ownBindingsOfDecoratedClasses;
    return findSymbol<SymbolId>(ownBindings !== null ? ownBindings.all() : [], inner, u32Cmp);
  }

  functionFlags(this: Pinned<BoundInInArena>, function_: FnId): FunctionFlags {
    "use inline";
    const all = this.runtime.tables!.functionFlags;
    const flags = function_ < all.length ? all[function_] : null;
    return flags ?? 0;
  }

  memberClass(this: Pinned<BoundInInArena>, member: MemberId): ClassId | null {
    "use inline";
    const item = this.memberOwner[member];
    if (item.kind === MemberOwnerKind.Class) return item.value;
    return null;
  }

  functionClass(this: Pinned<BoundInInArena>, function_: FnId): ClassId | null {
    const owner = this.fns[function_].owner;
    if (owner.kind === FnOwnerKind.Member) {
      const member = owner.value;
      return this.memberClass(member);
    }
    return null;
  }

  defaultBinding(this: Pinned<BoundInInArena>, ident: ExprId): Binding {
    "use inline";
    return bindingFromSymbol(this.symbolOfExpr(ident));
  }

  declaredPatternSymbol(this: Pinned<BoundInInArena>, pattern: PatId): SymbolId {
    const declared = this.runtime.tables!.declarations.declaredSymbols;
    return (
      findSymbol<Decl>(declared !== null ? declared.all() : [], { kind: DeclKind.Var, value: pattern }, declCmp) ??
      this.fileBinding(this.patSymbol[pattern])
    );
  }

  fileBinding(this: Pinned<BoundInInArena>, declared: SymbolId): SymbolId {
    "use inline";
    if (symbolIdIsNone(declared) || (this.symbolFlags(declared) & SYM_FLAGS_EXPORT_VALUE) === 0) return declared;
    return this.fileBindingOfExportedValue(declared);
  }

  /** Whether the file or the namespace around it exports the declaration. */
  isExportedByContainer(this: Pinned<BoundInInArena>, decl: Decl): boolean {
    const own = declarationSymbol_InArena(this, decl);
    return symbolIdIsSome(own) && symbolIdIsSome(this.symbol(own).parent);
  }

  /** The first of the local's declarations in the file that passes, with those that its table has refused. */
  firstDeclaration(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, local: SymbolId, passes: (a: Decl) => boolean): Decl | null {
    const listed = this.symbol(local);
    const first = listed.decls.find(item => passes(item)) ?? null;
    const list = this.redeclarations;
    const redeclarations: Lasting<Redeclaration[]> = list !== null ? list.all() : [];
    let best: Decl | null = null;
    let top: u32 | null = null;
    for (const redeclaration of redeclarations) {
      if (!(redeclaration.symbol === local && passes(redeclaration.decl))) continue;
      const decl = redeclaration.decl;
      let x: u32;
      switch (decl.kind) {
        case DeclKind.Enum: {
          const it = decl.value;
          const list = hir.enums;
          x = (list !== null ? list.all() : [])[it].namePos;
          break;
        }
        case DeclKind.Module: {
          const it = decl.value;
          const list = hir.modules;
          x = (list !== null ? list.all() : [])[it].namePos;
          break;
        }
        case DeclKind.Class: {
          const it = decl.value;
          x = hir.classes[it].namePos;
          break;
        }
        case DeclKind.Fn: {
          const it = decl.value;
          x = hir.fns[it].namePos;
          break;
        }
        default:
          x = 0xffffffff;
      }
      if (top === null || orderOf(x, top) < 0) {
        best = redeclaration.decl;
        top = x;
      }
    }
    const decls: Lasting<Decl[]> = first !== null ? [first] : [];
    const decls2: Lasting<Decl[]> = best !== null ? [best] : [];
    let best2: Decl | null = null;
    let top2: u32 | null = null;
    const count = decls.length;
    const count2 = count + decls2.length;
    for (let i = 0; i < count2; i++) {
      const decl: Decl = i < count ? decls[i] : decls2[i - count];
      let x: u32;
      switch (decl.kind) {
        case DeclKind.Enum: {
          const it = decl.value;
          const list = hir.enums;
          x = (list !== null ? list.all() : [])[it].namePos;
          break;
        }
        case DeclKind.Module: {
          const it = decl.value;
          const list = hir.modules;
          x = (list !== null ? list.all() : [])[it].namePos;
          break;
        }
        case DeclKind.Class: {
          const it = decl.value;
          x = hir.classes[it].namePos;
          break;
        }
        case DeclKind.Fn: {
          const it = decl.value;
          x = hir.fns[it].namePos;
          break;
        }
        default:
          x = 0xffffffff;
      }
      if (top2 === null || orderOf(x, top2) < 0) {
        best2 = decl;
        top2 = x;
      }
    }
    return best2;
  }

  /** The symbol under which the value of a local is exported. A type of the same name that conflicts with the value may have replaced the local's `exportSymbol`. */
  exportedValue(this: Pinned<BoundInInArena>, local: SymbolId): SymbolId {
    const isComputed = this.runtime.isComputed();
    let replaced: SymbolId | null;
    if (isComputed) {
      const list = this.runtime.tables!.declarations.exportedValues;
      replaced = findSymbol<SymbolId>(list !== null ? list.all() : [], local, u32Cmp);
    } else {
      replaced = null;
    }
    return replaced ?? this.exportSymbolOfValueSymbolIfExported(local);
  }

  fileBindingOfExportedValue(this: Pinned<BoundInInArena>, declared: SymbolId): SymbolId {
    "use noinline";
    const exported = this.exportedValue(declared);
    if (this.symbol(exported).parent === this.fileSymbol) return exported;
    return declared;
  }

  declaredBindingSymbol(this: Pinned<BoundInInArena>, decl: Decl): SymbolId | null {
    const declarations = this.runtime.tables!.declarations;
    switch (decl.kind) {
      case DeclKind.Var: {
        const pattern = decl.value;
        return this.declaredPatternSymbol(pattern);
      }
      case DeclKind.Param: {
        const pattern = decl.value;
        return this.declaredPatternSymbol(pattern);
      }
      case DeclKind.Require: {
        const pattern = decl.value;
        return this.declaredPatternSymbol(pattern);
      }
      case DeclKind.Fn:
      case DeclKind.Class:
      case DeclKind.Enum:
      case DeclKind.Module:
      case DeclKind.ExportExpr: {
        const list = declarations.declaredSymbols;
        return findSymbol<Decl>(list !== null ? list.all() : [], decl, declCmp) ?? this.fileBinding(declarationSymbol_InArena(this, decl));
      }
      case DeclKind.ImportDefault: {
        const import_ = decl.value;
        return symbolAt(declarations.importDefaultSymbols, import_);
      }
      case DeclKind.ImportNamespace: {
        const import_ = decl.value;
        return symbolAt(declarations.importNamespaceSymbols, import_);
      }
      case DeclKind.ImportSpec: {
        const spec = decl.value;
        return symbolAt(declarations.importSpecSymbols, spec);
      }
      case DeclKind.ImportEquals: {
        const import_ = decl.value;
        const list = declarations.importEqualsSymbols;
        return symbolAt(list !== null ? list.all() : [], import_);
      }
      default:
        return null;
    }
  }

  initializedPatternBinding(this: Pinned<BoundInInArena>, name: PatId): Binding {
    const list = this.runtime.tables!.references.initializedBindings;
    const binding = findEntry<PatId, Binding>(list !== null ? list.all() : [], name, u32Cmp);
    if (binding !== null) return binding;
    return bindingFromSymbol(this.declaredPatternSymbol(name));
  }

  bindingUnderGoal(this: Pinned<BoundInInArena>, binding: Binding): Binding {
    "use inline";
    if (binding.kind === BindingTag.Arguments && binding.value.kind === CodeUnitKind.File) {
      if (this.runtime.tables!.isModule) return { kind: BindingTag.Free };
    }
    return binding;
  }

  binding(this: Pinned<BoundInInArena>, ident: ExprId): Binding {
    const run = Math.trunc(ident / IDENTS_IN_RUN);
    const all = this.runtime.tables!.references.identBindingRuns;
    const to = run + 2;
    if (run <= to && to <= all.length && to - run === 2) {
      const start = all[run];
      const end = all[run + 1];
      if (start !== end) return this.bindingInRun(ident, start, end);
    }
    return this.defaultBinding(ident);
  }

  bindingInRun(this: Pinned<BoundInInArena>, ident: ExprId, start: u32, end: u32): Binding {
    "use noinline";
    const entries = subarray(this.runtime.tables!.references.identBindings, start, end);
    const result = entries.find(item => item[0] === ident) ?? null;
    if (result !== null) {
      const binding = result[1];
      return this.bindingUnderGoal(binding);
    }
    return this.defaultBinding(ident);
  }

  declaredSymbol(this: Pinned<BoundInInArena>, decl: Decl): SymbolId {
    "use inline";
    return this.declaredBindingSymbol(decl) ?? this.symbolOfDeclaration(decl);
  }

  exportedBinding(this: Pinned<BoundInInArena>, spec: ExportSpecId): Binding {
    const list = this.runtime.tables!.references.exportedBindings;
    const binding = findEntry<ExportSpecId, Binding>(list !== null ? list.all() : [], spec, u32Cmp);
    return binding !== null ? this.bindingUnderGoal(binding) : { kind: BindingTag.Free };
  }

  entityRootBinding(this: Pinned<BoundInInArena>, import_: ImportEqualsId): Binding {
    const list = this.runtime.tables!.references.entityRootBindings;
    const binding = findEntry<ImportEqualsId, Binding>(list !== null ? list.all() : [], import_, u32Cmp);
    return binding !== null ? this.bindingUnderGoal(binding) : { kind: BindingTag.Free };
  }

  /** Whether an export specifier or an import-equals declaration names `symbol`. */
  isNamedByExport(this: Pinned<BoundInInArena>, symbol: SymbolId): boolean {
    const binding: Binding = { kind: BindingTag.Symbol, value: symbol };
    const references = this.runtime.tables!.references;
    const list = references.exportedBindings;
    const all: Lasting<[u32, Binding][]> = list !== null ? list.all() : [];
    if (all.some(x => equalsBinding(x[1], binding))) return true;
    const entityRootBindings = references.entityRootBindings;
    const bindings: Lasting<[u32, Binding][]> = entityRootBindings !== null ? entityRootBindings.all() : [];
    return bindings.some(x => equalsBinding(x[1], binding));
  }

  exportsValue(this: Pinned<BoundInInArena>, statement: StmtId): boolean {
    const declared = this.runtime.tables!.declarations.declaredSymbols;
    return (
      findSymbol<Decl>(declared !== null ? declared.all() : [], { kind: DeclKind.ExportExpr, value: statement }, declCmp) !== SYMBOL_ID_NONE
    );
  }

  hasRuntimeValue(this: Pinned<BoundInInArena>, symbol: SymbolId): boolean {
    return !hasBit(this.runtime.tables!.declarations.valuelessSymbols, symbol);
  }

  lastMadeEnumMember(this: Pinned<BoundInInArena>, member: EnumMemberId): EnumMemberId | null {
    const symbol = this.declaredSymbol({ kind: DeclKind.EnumMember, value: member });
    const list = this.redeclarations;
    const all: Lasting<Redeclaration[]> = list !== null ? list.all() : [];
    let last: u32 | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const it = all[i];
      const decl = it.decl;
      const enumMemberId: EnumMemberId | null =
        decl.kind === DeclKind.EnumMember && it.symbol === symbol && this.hasRuntimeValue(this.declaredSymbol(it.decl)) ? decl.value : null;
      if (enumMemberId !== null) {
        last = enumMemberId;
        break;
      }
    }
    return last ?? (this.hasRuntimeValue(symbol) ? member : null);
  }

  exportedVariable(this: Pinned<BoundInInArena>, declaration: Decl): SymbolId | null {
    const local = symbolIdSome(this.declaredSymbol(declaration));
    if (local === null) return null;
    const list = this.runtime.tables!.declarations.boundWithoutExport;
    const isShown = !hasBit(list !== null ? list.all() : [], local);
    return isShown && this.hasRuntimeValue(local) ? local : null;
  }

  initialState(this: Pinned<BoundInInArena>, symbol: SymbolId): InitialState {
    switch (this.bindingKind(symbol)) {
      case BindingKind.Var:
        return InitialState.Undefined;
      case BindingKind.TypeScriptContainer: {
        const at = this.symbolScope(symbol);
        const scope = at < this.scopes.length ? this.scopes[at] : null;
        const hasDeadZone = scope === null || scope.kind.kind === ScopeKindTag.File;
        if (hasDeadZone) return InitialState.Undefined;
        return InitialState.Uninitialized;
      }
      case BindingKind.Function:
      case BindingKind.FunctionName:
      case BindingKind.SimpleCatchParameter:
        return InitialState.Initialized;
      case BindingKind.Parameter: {
        const at = this.symbolScope(symbol);
        const scope = at < this.scopes.length ? this.scopes[at] : null;
        if (scope !== null) {
          const kind = scope.kind;
          if (kind.kind === ScopeKindTag.Fn) {
            const function_ = kind.value;
            const flags = this.functionFlags(function_);
            if ((flags & FUNCTION_FLAGS_HAS_PARAMETER_EXPRESSIONS) !== 0) return InitialState.Uninitialized;
          } else if (!(kind.kind === ScopeKindTag.Module || kind.kind === ScopeKindTag.Enum)) {
            return InitialState.Uninitialized;
          }
        } else {
          return InitialState.Uninitialized;
        }
        return InitialState.Initialized;
      }
      case BindingKind.ClassInnerName:
        if (this.ownBindingOfDecoratedClass(symbol) !== null) return InitialState.Undefined;
        break;
    }
    return InitialState.Uninitialized;
  }

  initializedBinding(this: Pinned<BoundInInArena>, name: PatId): Binding {
    "use inline";
    return this.bindingUnderGoal(this.initializedPatternBinding(name));
  }

  /** The variable that the declaration of `name` stores into, unless the object of a `with` may take the value. */
  staticInitializedSymbol(this: Pinned<BoundInInArena>, name: PatId): SymbolId | null {
    const binding = this.initializedBinding(name);
    if (binding.kind !== BindingTag.Symbol) return null;
    return this.dynamicLookupScope({ kind: NodeDataKind.Pat, value: name }) === null ? binding.value : null;
  }

  /** The binding of a name that no object of a `with` and no variable of a direct eval may hide. */
  staticBinding(this: Pinned<BoundInInArena>, ident: ExprId): Binding | null {
    if (this.dynamicLookupScope({ kind: NodeDataKind.Expr, value: ident }) === null) return this.binding(ident);
    return null;
  }

  dynamicLookupScope(this: Pinned<BoundInInArena>, node: NodeData): ScopeId | null {
    "use inline";
    const references = this.runtime.tables!.references;
    const list = references.dynamicIdentLookups;
    if (
      (list !== null ? list.all() : []).length === 0 &&
      (references.dynamicDeclaratorLookups !== null ? references.dynamicDeclaratorLookups.all() : []).length === 0
    )
      return null;
    return this.findDynamicLookupScope(node);
  }

  findDynamicLookupScope(this: Pinned<BoundInInArena>, node: NodeData): ScopeId | null {
    "use cold";
    const references = this.runtime.tables!.references;
    if (node.kind === NodeDataKind.Expr) {
      const ident = node.value;
      const list = references.dynamicIdentLookups;
      return findEntry<ExprId, ScopeId>(list !== null ? list.all() : [], ident, u32Cmp);
    }
    if (node.kind === NodeDataKind.Pat) {
      const name = node.value;
      const list = references.dynamicDeclaratorLookups;
      return findEntry<PatId, ScopeId>(list !== null ? list.all() : [], name, u32Cmp);
    }
    return null;
  }

  fieldInitializerScope(this: Pinned<BoundInInArena>, member: MemberId): ScopeId | null {
    const list = this.runtime.tables!.fieldInitializerScopes;
    return findEntry<MemberId, ScopeId>(list !== null ? list.all() : [], member, u32Cmp);
  }

  codeUnit(this: Pinned<BoundInInArena>, scope: ScopeId): CodeUnit {
    "use inline";
    const all = this.runtime.tables!.declarations.scopeUnits;
    const unit = scope < all.length ? all[scope] : null;
    return unit ?? { kind: CodeUnitKind.File };
  }

  topScope(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, unit: CodeUnit): ScopeId {
    switch (unit.kind) {
      case CodeUnitKind.File:
        return this.scopeOfDeclaration(hir, { kind: DeclKind.File });
      case CodeUnitKind.Function: {
        const function_ = unit.value;
        return this.fns[function_].scope;
      }
      case CodeUnitKind.FieldInitializer: {
        const member = unit.value;
        return this.fieldInitializerScope(member) ?? SCOPE_ID_NONE;
      }
    }
  }

  isStrictScope(this: Pinned<BoundInInArena>, scope: ScopeId): boolean {
    return this.runtime.tables!.areAllScopesStrict || hasBit(this.runtime.tables!.strictScopes, scope);
  }

  fileUsesArguments(this: Pinned<BoundInInArena>): boolean {
    return this.runtime.tables!.fileUsesArguments;
  }

  letsMadeRequiresOutOfSight(this: Pinned<BoundInInArena>, ask: () => boolean): boolean {
    const tables = this.runtime.tables;
    if (tables!.letsMadeRequiresOutOfSightAt[0] === null) {
      const turn = beginOnce(addressOfElement(tables!.letsMadeRequiresOutOfSightAt, 0));
      try {
        if (tables!.letsMadeRequiresOutOfSightAt[0] === null) {
          tables!.letsMadeRequiresOutOfSightAt[0] = null;
          tables!.letsMadeRequiresOutOfSightAt[0] = ask();
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return tables!.letsMadeRequiresOutOfSightAt[0]!;
  }

  redeclaredOwnRequire(this: Pinned<BoundInInArena>, find: () => SymbolId | null): SymbolId | null {
    const tables = this.runtime.tables;
    if (tables!.redeclaredOwnRequireAt[0] === undefined) {
      const turn = beginOnce(addressOfElement(tables!.redeclaredOwnRequireAt, 0));
      try {
        if (tables!.redeclaredOwnRequireAt[0] === undefined) {
          tables!.redeclaredOwnRequireAt[0] = undefined as u32 | null | undefined;
          tables!.redeclaredOwnRequireAt[0] = find();
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return defined(tables!.redeclaredOwnRequireAt[0]);
  }

  stores(this: Pinned<BoundInInArena>): Lasting<SymbolStore[]> {
    return this.runtime.tables!.references.stores;
  }

  mayRequireGetMembers(this: Pinned<BoundInInArena>, compute: () => boolean): boolean {
    const tables = this.runtime.tables;
    if (tables!.mayRequireGetMembersAt[0] === null) {
      const turn = beginOnce(addressOfElement(tables!.mayRequireGetMembersAt, 0));
      try {
        if (tables!.mayRequireGetMembersAt[0] === null) {
          tables!.mayRequireGetMembersAt[0] = null;
          tables!.mayRequireGetMembersAt[0] = compute();
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return tables!.mayRequireGetMembersAt[0]!;
  }

  importMetaMayBeModified(this: Pinned<BoundInInArena>): boolean {
    return this.runtime.tables!.importMetaMayBeModified;
  }

  /**
   * Whether this file itself writes `import.meta.url` or another of its paths. Code that gets
   * `import.meta` from this file isn't looked at.
   */
  writesImportMetaPath(this: Pinned<BoundInInArena>): boolean {
    return this.runtime.tables!.writesImportMetaPath;
  }

  mayNameOwnPath(this: Pinned<BoundInInArena>): boolean {
    return this.runtime.tables!.mayNameOwnPath;
  }

  mayNameOwnRequire(this: Pinned<BoundInInArena>): boolean {
    return this.runtime.tables!.mayNameOwnRequire;
  }

  storesTo(this: Pinned<BoundInInArena>, symbol: SymbolId): Lasting<SymbolStore[]> {
    const stores = this.runtime.tables!.references.stores;
    const start = partitionPoint(stores, 0, stores.length, store => symbolIdCmp(store.symbol, symbol) < 0);
    const len = partitionPoint(stores, start, stores.length, store => store.symbol === symbol);
    return subarray(stores, start, start + len);
  }

  isStoreTarget(this: Pinned<BoundInInArena>, ident: ExprId): boolean {
    return hasBit(this.runtime.tables!.references.storeTargets, ident);
  }

  isVisibleToEval(this: Pinned<BoundInInArena>, symbol: SymbolId): boolean {
    return hasBit(this.runtime.tables!.references.evalVisibleSymbols, symbol);
  }

  evalScope(this: Pinned<BoundInInArena>, call: ExprId): EvalScope | null {
    const list = this.runtime.tables!.references.evalScopes;
    return findEntry<ExprId, EvalScope>(list !== null ? list.all() : [], call, u32Cmp);
  }

  bindingStabilityIgnoring(this: Pinned<BoundInInArena>, symbol: SymbolId, isDeadStore: (a: ExprId) => boolean): BindingStability {
    "use inline";
    const recorded = this.bindingStability(symbol);
    if (recorded === BindingStability.Stored) return this.stabilityOfStoredBinding(symbol, isDeadStore);
    return recorded;
  }

  stabilityOfStoredBinding(this: Pinned<BoundInInArena>, symbol: SymbolId, isDeadStore: (a: ExprId) => boolean): BindingStability {
    "use noinline";
    const stores = this.runtime.tables!.references.stores;
    const start = partitionPoint(stores, 0, stores.length, store => symbolIdCmp(store.symbol, symbol) < 0);
    for (let i = start; i < stores.length; i++) {
      const store = stores[i];
      if (store.symbol !== symbol) break;
      if (!isDeadStore(store.target)) return BindingStability.Stored;
    }
    return BindingStability.Stable;
  }

  bindingStability(this: Pinned<BoundInInArena>, symbol: SymbolId): BindingStability {
    "use inline";
    const all = this.runtime.tables!.stability.stabilities;
    const recorded = symbol < all.length ? all[symbol] : null;
    return recorded ?? BindingStability.NoBinding;
  }

  isStableBinding(this: Pinned<BoundInInArena>, symbol: SymbolId): boolean {
    "use inline";
    return this.bindingStability(symbol) === BindingStability.Stable;
  }

  /** Nothing but a direct eval, which may never run, stores into the initialized binding. */
  isStableBesideEvals(this: Pinned<BoundInInArena>, symbol: SymbolId): boolean {
    switch (this.bindingStability(symbol)) {
      case BindingStability.Stable:
        return true;
      case BindingStability.VisibleToEval:
        return this.initializingDeclaration(symbol) !== null && this.storesTo(symbol).length === 0;
      default:
        return false;
    }
  }

  bindingInitializer(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, symbol: SymbolId): BindingInitializer {
    return findBindingInitializer(hir, this, symbol);
  }

  initializingDeclaration(this: Pinned<BoundInInArena>, symbol: SymbolId): Decl | null {
    "use inline";
    const all = this.runtime.tables!.stability.initializers;
    const recorded = symbol < all.length ? all[symbol] : undefined;
    return recorded !== undefined ? recorded : null;
  }

  privateName(this: Pinned<BoundInInArena>, name: PrivateNameId): PrivateName {
    "use inline";
    const list = this.runtime.tables!.privateNames.names;
    return (list !== null ? list.all() : [])[name];
  }

  privateNameOfReference(this: Pinned<BoundInInArena>, reference: ExprId): PrivateNameId | null {
    const list = this.runtime.tables!.privateNames.references;
    return findEntry<ExprId, PrivateNameId>(list !== null ? list.all() : [], reference, u32Cmp);
  }

  privateNameOfMember(this: Pinned<BoundInInArena>, member: MemberId): PrivateNameId | null {
    const list = this.runtime.tables!.privateNames.members;
    return findEntry<MemberId, PrivateNameId>(list !== null ? list.all() : [], member, u32Cmp);
  }

  innerClassSymbol(this: Pinned<BoundInInArena>, class_: ClassId): SymbolId {
    const symbols = this.runtime.tables!.declarations.innerClassSymbols;
    return findSymbol<ClassId>(symbols !== null ? symbols.all() : [], class_, u32Cmp) ?? SYMBOL_ID_NONE;
  }

  containerParameter(this: Pinned<BoundInInArena>, scope: ScopeId): SymbolId {
    const parameters = this.runtime.tables!.declarations.containerParameters;
    return findSymbol<ScopeId>(parameters !== null ? parameters.all() : [], scope, u32Cmp) ?? SYMBOL_ID_NONE;
  }

  isAppendedSymbol(this: Pinned<BoundInInArena>, symbol: SymbolId): boolean {
    return (
      this.runtime.isComputed() && symbol >= this.runtime.tables!.firstAppendedSymbol && symbol < this.runtime.tables!.appendedSymbolEnd
    );
  }

  isEarlyErrorRedeclaration(this: Pinned<BoundInInArena>, redeclaration: usize): boolean {
    if (!this.runtime.isComputed()) return false;
    const indexes = this.runtime.tables!.earlyErrorRedeclarations;
    const all: Lasting<u32[]> = indexes !== null ? indexes.all() : [];
    const key = redeclaration >>> 0;
    return !(searchBy(all, x => orderOf(x, key)) instanceof ThrownUsize);
  }

  namesTakenFromImports(this: Pinned<BoundInInArena>): Lasting<[SymbolId, SymbolId][]> {
    "use inline";
    if (this.runtime.isComputed()) {
      const list = this.runtime.tables!.declarations.namesTakenFromImports;
      return list !== null ? list.all() : [];
    }
    return [];
  }

  isEvaluatedIdent(this: Pinned<BoundInInArena>, e: ExprId): boolean {
    return hasBit(this.runtime.tables!.references.evaluatedIdents, e);
  }

  /** `function` is a function expression that its own code can get hold of. */
  findsItself(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, function_: FnId): boolean {
    const ways = FUNCTION_FLAGS_USES_ARGUMENTS | FUNCTION_FLAGS_HAS_DIRECT_EVAL | FUNCTION_FLAGS_MENTIONS_OWN_NAME;
    return hir.fns[function_].kind !== FnKind.Arrow && (this.functionFlags(function_) & ways) !== 0;
  }

  isCalledOnlyWhereWritten(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, function_: FnId): boolean {
    "use inline";
    return this.getImmediatelyInvokedFunctionExpression(hir, function_) !== null && !this.findsItself(hir, function_);
  }

  identBindings(this: Pinned<BoundInInArena>): Lasting<[ExprId, Binding][]> {
    return this.runtime.tables!.references.identBindings;
  }

  /** `GetCombinedModifierFlags` */
  modifierFlags(this: Pinned<BoundInInArena>, f: Pinned<FileInInArena>, decl: Decl): Flags {
    switch (decl.kind) {
      case DeclKind.Var: {
        let pat: PatId = decl.value;
        for (;;) {
          const item = this.patParent[pat];
          if (item.kind === PatParentKind.Prop || item.kind === PatParentKind.Elem) {
            pat = item.first;
          } else {
            if (item.kind === PatParentKind.Var) {
              const d = item.value;
              return f.varDecls[d].flags;
            }
            return 0;
          }
        }
        break;
      }
      case DeclKind.Fn: {
        const it = decl.value;
        return f.fns[it].flags;
      }
      case DeclKind.Class: {
        const it = decl.value;
        return f.classes[it].flags;
      }
      case DeclKind.Interface: {
        const it = decl.value;
        return f.interfaces[it].flags;
      }
      case DeclKind.Alias: {
        const it = decl.value;
        return f.aliases[it].flags;
      }
      case DeclKind.Enum: {
        const it = decl.value;
        const list = f.enums;
        return (list !== null ? list.all() : [])[it].flags;
      }
      case DeclKind.Module: {
        const it = decl.value;
        const list = f.modules;
        return (list !== null ? list.all() : [])[it].flags;
      }
      case DeclKind.ImportEquals: {
        const it = decl.value;
        const list = f.importEquals;
        return (list !== null ? list.all() : [])[it].flags;
      }
      default:
        return 0;
    }
  }

  /** Whether the declaration makes the object of a namespace, or adds to it, when it runs. */
  makesNamespaceObject(this: Pinned<BoundInInArena>, f: Pinned<FileInInArena>, m: ModuleId): boolean {
    const list = f.modules;
    const moduleName = (list !== null ? list.all() : [])[m].name;
    const holds = moduleName.kind === ModuleNameKind.Ident && !(f.modules !== null ? f.modules.all() : [])[m].isErased;
    return holds && (this.moduleInstanceState !== null ? this.moduleInstanceState.all() : [])[m] !== ModuleInstanceState.NonInstantiated;
  }

  symbol(this: Pinned<BoundInInArena>, id: SymbolId): BindSymbol {
    "use inline";
    const symbol = this.symbols.get(id);
    return symbol!;
  }

  symbolFlags(this: Pinned<BoundInInArena>, id: SymbolId): SymFlags {
    "use inline";
    const flags = this.symbols.flags(id);
    return flags!;
  }

  /** Returns the parent of `e`, or `Parent.None` if `e` isn't an expression of this file. */
  parentOfExpr(this: Pinned<BoundInInArena>, e: ExprId): Parent {
    "use inline";
    const parent = e < this.exprParent.length ? this.exprParent[e] : null;
    return packedParentGet(parent ?? 0);
  }

  /** Returns the parent of `s`, or `Parent.None` if `s` isn't a statement of this file. */
  parentOfStmt(this: Pinned<BoundInInArena>, s: StmtId): Parent {
    "use inline";
    const parent = s < this.stmtParent.length ? this.stmtParent[s] : null;
    return packedParentGet(parent ?? 0);
  }

  /**
   * Returns the expression that `e` is a part of, if it's a part of one. For the value of a property, that's the object
   * literal.
   */
  parentExpr(this: Pinned<BoundInInArena>, e: ExprId): ExprId | null {
    const parentOfExpr = this.parentOfExpr(e);
    if (parentOfExpr.kind === ParentKind.Expr) {
      return parentOfExpr.value;
    }
    if (parentOfExpr.kind === ParentKind.Prop) {
      const p = parentOfExpr.value;
      return this.propOwner[p];
    }
    return null;
  }

  /** True if `s` is the initializer of a `for` statement, or the left side of a `for`-`in` or `for`-`of` statement. */
  isHeadOfFor(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, s: StmtId): boolean {
    const parentOfStmt = this.parentOfStmt(s);
    if (parentOfStmt.kind !== ParentKind.Stmt) return false;
    const above = parentOfStmt.value;
    const kind = hir.stmts[above].kind;
    switch (kind.kind) {
      case StmtKindTag.For: {
        const head = kind.init;
        if (head === s) return true;
        break;
      }
      case StmtKindTag.ForIn: {
        const head = kind.left;
        if (head === s) return true;
        break;
      }
      case StmtKindTag.ForOf: {
        const head = kind.left;
        if (head === s) return true;
        break;
      }
    }
    return false;
  }

  /** Returns the statement that holds `e` if only expressions and a declarator are between them. */
  statementOfExpr(this: Pinned<BoundInInArena>, e: ExprId): StmtId | null {
    for (;;) {
      const parentOfExpr = this.parentOfExpr(e);
      switch (parentOfExpr.kind) {
        case ParentKind.Expr:
          e = parentOfExpr.value;
          break;
        case ParentKind.Stmt: {
          const statement = parentOfExpr.value;
          return stmtIdSome(statement);
        }
        case ParentKind.VarInit: {
          const declaration = parentOfExpr.value;
          return stmtIdSome(this.varStmt[declaration]);
        }
        default:
          return null;
      }
    }
  }

  isInsideExpr(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, inner: ExprId, outer: ExprId): boolean {
    if (inner === outer || hir.exprs[inner].pos < hir.exprs[outer].pos || hir.exprs[inner].end > hir.exprs[outer].end) return false;
    let at: ExprId = inner;
    for (;;) {
      const parentOfExpr = this.parentOfExpr(at);
      if (parentOfExpr.kind !== ParentKind.Expr) break;
      const above = parentOfExpr.value;
      if (above === outer) return true;
      at = above;
    }
    return false;
  }

  /** Moves an assignment that is part of another one's value in front of it: `o.a = o.b = 0` creates `b` first. */
  moveInnerAssignmentsFirst(
    this: Pinned<BoundInInArena>,
    hir: Pinned<FileInInArena>,
    items: Pinned<Vec<StoreCandidate>>,
    assignmentOf: (a: StoreCandidate) => ExprId | null,
  ): Vec<StoreCandidate> {
    const found = items.all().some(item => {
      const assignment = assignmentOf(item);
      return assignment !== null && this.parentOfExpr(assignment).kind === ParentKind.Expr;
    });
    if (!found) return items.moved();
    const ordered = pinned(roomy<StoreCandidate>(items.length));
    const enclosing = pinned(new Vec<[u32 | null, StoreCandidate]>(128));
    for (const item of items.all()) {
      const assignment = assignmentOf(item);
      while (enclosing.length > 0) {
        const outer = enclosing.room[enclosing.length - 1][0];
        const isInside = outer !== null && assignment !== null && this.isInsideExpr(hir, assignment, outer);
        if (isInside) break;
        const exprId = enclosing.length > 0 ? enclosing.pop() : null;
        if (exprId !== null) ordered.push(exprId[1]);
      }
      enclosing.push([assignment, item]);
    }
    while (enclosing.length > 0) {
      const [, outer] = enclosing.pop();
      ordered.push(outer);
    }
    return ordered.moved();
  }

  /** Returns `exprSymbol` for `e`, or `NONE` if `e` isn't an expression of this file. */
  symbolOfExpr(this: Pinned<BoundInInArena>, e: ExprId): SymbolId {
    "use inline";
    return this.exprSymbol.idAt(e) ?? 0;
  }

  /** Returns `exprFlow` for `e`, or `UNREACHABLE` if `e` isn't an expression of this file. */
  flowOfExpr(this: Pinned<BoundInInArena>, e: ExprId): FlowId {
    "use inline";
    return this.exprFlow.idAt(e) ?? UNREACHABLE;
  }

  /** Returns `stmtFlow` for `s`, or `UNREACHABLE` if `s` isn't a statement of this file. */
  flowOfStmt(this: Pinned<BoundInInArena>, s: StmtId): FlowId {
    "use inline";
    return this.stmtFlow.idAt(s) ?? UNREACHABLE;
  }

  /** Returns the scope that encloses `s`, or `NONE` if `s` isn't a statement of this file. */
  scopeOfStmt(this: Pinned<BoundInInArena>, s: StmtId): ScopeId {
    "use inline";
    return this.stmtScope.idAt(s) ?? 0;
  }

  /** Returns the class at whose position a decorator with this `parent` is evaluated. */
  classOfDecorator(this: Pinned<BoundInInArena>, parent: Parent): ClassId {
    let member: MemberId;
    switch (parent.kind) {
      case ParentKind.ClassDecorator:
        return parent.value;
      case ParentKind.MemberDecorator:
        member = parent.value;
        break;
      case ParentKind.ParamDecorator: {
        const p = parent.value;
        const owner = this.fns[this.paramFn[p]].owner;
        if (owner.kind === FnOwnerKind.Member) member = owner.value;
        else return CLASS_ID_NONE;
        break;
      }
      default:
        return CLASS_ID_NONE;
    }
    const item = this.memberOwner[member];
    if (item.kind === MemberOwnerKind.Class) return item.value;
    return CLASS_ID_NONE;
  }

  /**
   * The nearest scope that isn't just a block. It's the binder's `container` when `scope` is its
   * `blockScopeContainer`.
   */
  containerScope(this: Pinned<BoundInInArena>, scope: ScopeId): ScopeId {
    for (;;) {
      const s = this.scopes[scope];
      const kind = s.kind;
      let isContainer: boolean;
      switch (kind.kind) {
        case ScopeKindTag.File:
        case ScopeKindTag.Module:
        case ScopeKindTag.Fn:
        case ScopeKindTag.Class:
        case ScopeKindTag.Interface:
        case ScopeKindTag.Enum:
          isContainer = true;
          break;
        default:
          isContainer = false;
      }
      if (isContainer || scopeIdIsNone(s.parent)) return scope;
      scope = s.parent;
    }
  }

  /**
   * `GetAssignmentTarget`: returns the node that assigns to `e`, if `e` is its target or part of
   * a pattern that's its target.
   */
  getAssignmentTarget(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, e: ExprId): AssignmentTarget | null {
    "use inline";
    return this.assignmentTarget(hir, e, true);
  }

  /**
   * True if the assignment `e` is how `{ name = value }` is stored: a
   * `ShorthandPropertyAssignment` with an `ObjectAssignmentInitializer`.
   */
  isShorthandPropertyAssignment(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, e: ExprId): boolean {
    "use inline";
    const parentOfExpr = this.parentOfExpr(e);
    if (parentOfExpr.kind === ParentKind.Prop) {
      const p = parentOfExpr.value;
      if (hir.props[p].kind === PropKind.Shorthand) return true;
    }
    return false;
  }

  /**
   * `GetAssignmentTarget` and `accessKind` walk up the parents the same way, except that the
   * latter looks through neither `!` nor `...`.
   */
  assignmentTarget(
    this: Pinned<BoundInInArena>,
    hir: Pinned<FileInInArena>,
    e: ExprId,
    seesThroughSpread: boolean,
  ): AssignmentTarget | null {
    "use inline";
    const assignmentTargetOrPatternAround = this.assignmentTargetOrPatternAround(hir, e, seesThroughSpread);
    if (assignmentTargetOrPatternAround.kind === ControlFlowKind.Continue) {
      const pattern = assignmentTargetOrPatternAround.value;
      return this.assignmentTargetOfPattern(hir, pattern, seesThroughSpread);
    }
    const target = assignmentTargetOrPatternAround.value;
    return target;
  }

  assignmentTargetOfPattern(
    this: Pinned<BoundInInArena>,
    hir: Pinned<FileInInArena>,
    e: ExprId,
    seesThroughSpread: boolean,
  ): AssignmentTarget | null {
    "use noinline";
    // Most walks end within a few steps.
    let steps: u32 = 1;
    for (;;) {
      const assignmentTargetOrPatternAround = this.assignmentTargetOrPatternAround(hir, e, seesThroughSpread);
      if (assignmentTargetOrPatternAround.kind === ControlFlowKind.Continue) {
        e = assignmentTargetOrPatternAround.value;
      } else {
        const target = assignmentTargetOrPatternAround.value;
        return target;
      }
      steps = (steps + 1) >>> 0;
      // FOR SPEED: a value that lies n literals deep would climb out of all n of them to learn that the outermost isn't
      // assigned to.
      if (steps > STEPS_WITHOUT_LOOKUP && this.listsAssignmentPatterns) {
        const kind = hir.exprs[e].kind;
        if (kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array) {
          const list = this.assignmentPatterns;
          const all: Lasting<u32[]> = list !== null ? list.all() : [];
          if (searchBy(all, x => u32Cmp(x, e)) instanceof ThrownUsize) return null;
        }
      }
    }
  }

  /** One step of `GetAssignmentTarget`. */
  getAssignmentTargetOrPatternAround(
    this: Pinned<BoundInInArena>,
    hir: Pinned<FileInInArena>,
    e: ExprId,
  ): ControlFlow<AssignmentTarget | null, ExprId> {
    return this.assignmentTargetOrPatternAround(hir, e, true);
  }

  assignmentTargetOrPatternAround(
    this: Pinned<BoundInInArena>,
    hir: Pinned<FileInInArena>,
    e: ExprId,
    seesThroughSpread: boolean,
  ): ControlFlow<AssignmentTarget | null, ExprId> {
    const parentOfExpr = this.parentOfExpr(e);
    let assignmentTarget: AssignmentTarget | null;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        if (exprIdIsSome(parent)) {
          const kind = hir.exprs[parent].kind;
          switch (kind.kind) {
            case ExprKindTag.Assign: {
              if (kind.target !== e) {
                assignmentTarget = null;
                break;
              }
              if (this.isShorthandPropertyAssignment(hir, parent)) {
                // `{ name = value }` is a `ShorthandPropertyAssignment`.
                return { kind: ControlFlowKind.Continue, value: parent };
              }
              const op = kind.op !== 255 ? (kind.op as BinOp) : null;
              assignmentTarget = { kind: AssignmentTargetKind.Assign, value: op ?? 255 };
              break;
            }
            case ExprKindTag.Unary:
              if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
                assignmentTarget = { kind: AssignmentTargetKind.Unary };
                break;
              }
              assignmentTarget = null;
              break;
            case ExprKindTag.Array:
              return { kind: ControlFlowKind.Continue, value: parent };
            case ExprKindTag.Spread:
            case ExprKindTag.NonNull:
              if (seesThroughSpread) return { kind: ControlFlowKind.Continue, value: parent };
              assignmentTarget = null;
              break;
            default:
              assignmentTarget = null;
          }
          break;
        }
        assignmentTarget = null;
        break;
      }
      case ParentKind.Prop: {
        const p = parentOfExpr.value;
        // The value of `name: value` and of `...value`, and the assignment that
        // `{ name = value }` is stored as.
        const owner = this.propOwner[p];
        const holds = exprIdIsNone(owner) || hir.exprs[owner].kind.kind !== ExprKindTag.Object;
        const holds2 =
          holds ||
          (hir.props[p].kind === PropKind.Spread && !seesThroughSpread) ||
          holdsFor(hir.props[p].kind, kind => !(kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Spread));
        if (holds2) assignmentTarget = null;
        else return { kind: ControlFlowKind.Continue, value: owner };
        break;
      }
      case ParentKind.Stmt: {
        const s = parentOfExpr.value;
        if (stmtIdIsSome(s)) {
          assignmentTarget = targetOfForInOrOf(hir, this.parentOfStmt(s), s);
          break;
        }
        assignmentTarget = null;
        break;
      }
      default:
        assignmentTarget = null;
    }
    return { kind: ControlFlowKind.Break, value: assignmentTarget };
  }

  /**
   * `IsVariableDeclarationInitializedToRequire` for the variable declaration or the binding
   * element whose name is `pat`. Returns the module. For a binding element (in an object or
   * array pattern, with or without `...`), also returns the export that
   * `getExternalModuleMember` looks up. That's the text of `PropertyNameOrName()`, or `NONE` if
   * it's neither an identifier nor a string literal.
   */
  requiredBy(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, pat: PatId): [SemaAtom, SemaAtom | null] | null {
    if (!hir.isJs) return null;
    const item = this.patParent[pat];
    let pattern: u32;
    let propertyName: PatProp | null;
    switch (item.kind) {
      case PatParentKind.Var: {
        const moduleRequired = moduleRequiredBy(hir, item.value);
        if (moduleRequired === null) return null;
        return [moduleRequired, null];
      }
      case PatParentKind.Prop: {
        const { first: pattern2, second: p } = item;
        pattern = pattern2;
        propertyName = hir.patProps[p];
        break;
      }
      case PatParentKind.Elem:
        pattern = item.first;
        propertyName = null;
        break;
      case PatParentKind.Param:
      case PatParentKind.None:
        return null;
    }
    const item2 = this.patParent[pattern];
    if (item2.kind !== PatParentKind.Var) return null;
    const d = item2.value;
    const name = propertyNameOrName(hir, pat, propertyName);
    const moduleRequired = moduleRequiredBy(hir, d);
    if (moduleRequired === null) return null;
    return [moduleRequired, name];
  }

  /** `getExportSymbolOfValueSymbolIfExported`, before `getMergedSymbol`. */
  exportSymbolOfValueSymbolIfExported(this: Pinned<BoundInInArena>, symbol: SymbolId): SymbolId {
    if ((this.symbolFlags(symbol) & SYM_FLAGS_EXPORT_VALUE) === 0) return symbol;
    return symbolIdSome(this.symbol(symbol).exportSymbol) ?? symbol;
  }

  /** The table's entries, in symbol creation order. */
  table(this: Pinned<BoundInInArena>, table: TableId): Lasting<[SemaAtom, SymbolId][]> {
    "use inline";
    if (tableIdIsNone(table)) return [];
    const [start, len] = this.tables[table];
    return subarray(this.entries, start, (start + len) >>> 0);
  }

  entriesToScan(this: Pinned<BoundInInArena>, table: TableId): Lasting<[SemaAtom, SymbolId][]> | null {
    "use inline";
    if (tableIdIsNone(table)) return [];
    const [start, len] = this.tables[table];
    return len <= 8 ? subarray(this.entries, start, (start + len) >>> 0) : null;
  }

  /**
   * `NameResolver.Resolve`: `IsSourceFile(location) || IsModuleDeclaration(location) &&
   * location.Flags&NodeFlagsAmbient != 0 && !IsGlobalScopeAugmentation(location)`, where `scope`
   * is that of `location`.
   */
  isExternalModule(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, scope: ScopeId): boolean {
    const kind = this.scopes[scope].kind;
    if (kind.kind === ScopeKindTag.File) return true;
    if (kind.kind === ScopeKindTag.Module) {
      const m = kind.value;
      const enclosingScopes = pinned(
        new Successors<ScopeId>(scope, given => (scopeIdIsSome(this.scopes[given].parent) ? this.scopes[given].parent : null)),
      );
      const list = hir.modules;
      const moduleName = (list !== null ? list.all() : [])[m].name;
      if (moduleName.kind === ModuleNameKind.Global) return false;
      if (hir.kind === FileKind.Declaration) return true;
      let found: boolean = false;
      for (let at: ScopeId | null = enclosingScopes.iteratorNext(); at !== null; at = enclosingScopes.iteratorNext()) {
        const kind = this.scopes[at].kind;
        if (kind.kind === ScopeKindTag.Module) {
          const it = kind.value;
          const list = hir.modules;
          if (((list !== null ? list.all() : [])[it].flags & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT) {
            found = true;
            break;
          }
        }
      }
      return found;
    }
    return false;
  }

  /** `NameResolver.Resolve`: true if `func` has its own `arguments`. */
  hasArguments(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, func: FnId): boolean {
    switch (hir.fns[func].kind) {
      case FnKind.Decl:
      case FnKind.Expr:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor:
        return true;
      case FnKind.Method: {
        // A method of a class or an object literal, not a method signature.
        const owner = this.fns[func].owner;
        let holds: boolean = false;
        if (owner.kind === FnOwnerKind.Member) {
          const m = owner.value;
          const item = this.memberOwner[m];
          if (item.kind === MemberOwnerKind.Interface || item.kind === MemberOwnerKind.TypeLiteral) holds = true;
        }
        return !holds;
      }
      default:
        return false;
    }
  }

  /**
   * `NameResolver.Resolve`'s restrictions on the locals of a function and of a conditional type.
   * Returns true if a local with `flags` is visible to a lookup for `meaning` that has just left
   * a scope of kind `from`.
   */
  isVisibleFrom(this: Pinned<BoundInInArena>, from: ScopeKind, flags: SymFlags, meaning: SymFlags): boolean {
    // Among the members of a class or an interface only the type parameters are in scope, as
    // types: `class C<T> { T = 1 }`.
    if ((flags & SYM_FLAGS_TYPE_PARAMETER) !== 0 && (meaning & SYM_FLAGS_TYPE) === 0) return false;
    if (!(from.kind === ScopeKindTag.TypeParamList || from.kind === ScopeKindTag.Param || from.kind === ScopeKindTag.ReturnType)) {
      if (from.kind === ScopeKindTag.Extends) return false;
      return true;
    }
    let f: FnId;
    // The `infer` type parameters of a conditional type are visible only from its true
    // branch.
    f = from.value;
    let seen: boolean = true;
    // Type parameters are the only types visible outside the body.
    if ((meaning & flags & SYM_FLAGS_TYPE) !== 0) seen = (flags & SYM_FLAGS_TYPE_PARAMETER) !== 0;
    if ((meaning & flags & SYM_FLAGS_VARIABLE) !== 0) {
      // A parameter redeclared by a `var` still counts as a parameter.
      const inBody = (flags & SYM_FLAGS_PARAMETER) === 0;
      // `useOuterVariableScopeInParameter`
      if (from.kind === ScopeKindTag.Param && inBody && !this.requiresScopeChange[f]) {
        seen = false;
      } else if ((flags & SYM_FLAGS_FUNCTION_SCOPED_VARIABLE) !== 0) {
        seen = from.kind === ScopeKindTag.Param || (from.kind === ScopeKindTag.ReturnType && !inBody);
      }
    }
    return seen;
  }

  /** `symbol.Declarations` of `p`'s symbol. `p` is an object literal member or a JSX attribute. */
  declarationsOfLiteralMember(this: Pinned<BoundInInArena>, p: PropId): Vec<PropId> {
    const symbol = arenaFewMapGet(this.propertySymbol, { kind: DeclKind.Property, value: p }, declCmp);
    if (symbol === null) {
      const vec = pinned(new Vec<u32>(64));
      vec.push(p);
      return vec.moved();
    }
    const all = this.symbol(symbol).decls;
    const vec = pinned(new Vec<u32>(64));
    for (const item of all) {
      const propId = item.kind === DeclKind.Property ? item.value : null;
      if (propId === null) continue;
      vec.push(propId);
    }
    return vec.moved();
  }

  firstDeclarationOfLiteralMember(this: Pinned<BoundInInArena>, p: PropId): PropId {
    const symbol = arenaFewMapGet(this.propertySymbol, { kind: DeclKind.Property, value: p }, declCmp);
    if (symbol === null) return p;
    const all = this.symbol(symbol).decls;
    let first: u32 | null = null;
    for (const item of all) {
      const propId = item.kind === DeclKind.Property ? item.value : null;
      if (propId !== null) {
        first = propId;
        break;
      }
    }
    return first ?? p;
  }

  /**
   * True if `m`, which has a name, has a symbol other than the one its container has under that
   * name.
   */
  isMemberNotInTable(this: Pinned<BoundInInArena>, m: MemberId): boolean {
    const symbol = this.symbols.get(this.memberSymbol[m]);
    if (symbol === null) return false;
    const container = this.symbol(symbol.parent);
    if (symbol.name === computed) return false;
    const all: Lasting<u32[]> = [container.members, container.exports];
    return all.every(x => this.lookup(x, symbol.name) !== this.memberSymbol[m]);
  }

  /** `getAssignmentTargetKind` */
  getAssignmentTargetKind(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, e: ExprId): AssignmentKind {
    const assignmentTarget = this.getAssignmentTarget(hir, e);
    if (assignmentTarget === null) return AssignmentKind.None;
    if (
      assignmentTarget !== null &&
      ((assignmentTarget.kind === AssignmentTargetKind.Assign &&
        (assignmentTarget.value === 255 ||
          (assignmentTarget.value !== 255 &&
            ((assignmentTarget.value as BinOp) === BinOp.And ||
              (assignmentTarget.value as BinOp) === BinOp.Or ||
              (assignmentTarget.value as BinOp) === BinOp.Nullish)))) ||
        assignmentTarget.kind === AssignmentTargetKind.ForInOrOf)
    )
      return AssignmentKind.Definite;
    return AssignmentKind.Compound;
  }

  /** `accessKind` */
  accessKind(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, e: ExprId): AccessKind {
    const assignmentTarget = this.assignmentTarget(hir, e, false);
    if (assignmentTarget === null) return AccessKind.Read;
    if (
      assignmentTarget !== null &&
      ((assignmentTarget.kind === AssignmentTargetKind.Assign && assignmentTarget.value === 255) ||
        assignmentTarget.kind === AssignmentTargetKind.ForInOrOf)
    )
      return AccessKind.Write;
    return AccessKind.ReadWrite;
  }

  /** `IsWriteAccess`, for the checker. It looks through no `as`, no `!` and no `...`: whoever compiles asks `isStoredTo`. */
  isWriteAccess(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, e: ExprId): boolean {
    return this.accessKind(hir, e) !== AccessKind.Read;
  }

  /** `e`, or the outermost of the type assertions around it: `(e as T)!`. */
  outermostTypeAssertion(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, e: ExprId): ExprId {
    for (;;) {
      const parentOfExpr = this.parentOfExpr(e);
      if (parentOfExpr.kind !== ParentKind.Expr) break;
      const parent = parentOfExpr.value;
      if (fileInTypeAssertionOperand(hir, parent) !== e) break;
      e = parent;
    }
    return e;
  }

  /**
   * Whether the program that runs stores to `e`. The type assertions around a target leave nothing behind there, and a rest element is stored to like any other:
   * `(e as T) = v`, `e! += v`, `[...e] = v`, `({ ...e } = v)`, `for ((<T>e) of v);`.
   */
  isStoredTo(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, e: ExprId): boolean {
    const target = this.outermostTypeAssertion(hir, e);
    return this.getAssignmentTarget(hir, target) !== null;
  }

  /** `IsWriteOnlyAccess` */
  isWriteOnlyAccess(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, e: ExprId): boolean {
    return this.accessKind(hir, e) === AccessKind.Write;
  }

  /**
   * `markNodeAssignmentsWorker`: the identifiers that resolve to `symbol` and are assignment
   * targets, in source order.
   */
  assignmentsTo(this: Pinned<BoundInInArena>, symbol: SymbolId): Lasting<[SymbolId, ExprId][]> {
    const from = partitionPoint(this.assignments, 0, this.assignments.length, a => a[0] < symbol);
    const len = partitionPoint(this.assignments, from, this.assignments.length, a => a[0] === symbol);
    return subarray(this.assignments, from, from + len);
  }

  /**
   * `GetImmediatelyInvokedFunctionExpression`: returns the call if the function expression or
   * arrow function `f` is immediately invoked.
   */
  getImmediatelyInvokedFunctionExpression(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, f: FnId): CallId | null {
    const owner = this.fns[f].owner;
    if (owner.kind === FnOwnerKind.Expr) {
      const e = owner.value;
      const kind = hir.fns[f].kind;
      if (kind === FnKind.Expr || kind === FnKind.Arrow) {
        const parentOfExpr = this.parentOfExpr(e);
        if (parentOfExpr.kind === ParentKind.Expr) {
          const parent = parentOfExpr.value;
          if (exprIdIsSome(parent)) {
            const kind = hir.exprs[parent].kind;
            if (kind.kind === ExprKindTag.Call) {
              const call = kind.value;
              if (hir.calls[call].callee === e) return call;
            }
          }
        }
      }
    }
    return null;
  }

  /** `GetAssignedName`: returns the name position of the target that `e` is directly assigned to. */
  getAssignedName(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, e: ExprId): u32 | null {
    if (isParenthesized(hir, e)) return null;
    const parentOfExpr = this.parentOfExpr(e);
    switch (parentOfExpr.kind) {
      case ParentKind.Prop: {
        const p = parentOfExpr.value;
        if (hir.props[p].kind === PropKind.Init) {
          // Not a JSX attribute.
          const owner = this.propOwner[p];
          return exprIdIsSome(owner) && hir.exprs[owner].kind.kind === ExprKindTag.Object ? hir.props[p].pos : null;
        }
        return null;
      }
      case ParentKind.PatPropDefault: {
        const p = parentOfExpr.value;
        return hir.pats[hir.patProps[p].value].pos;
      }
      case ParentKind.PatElemDefault: {
        const p = parentOfExpr.value;
        return hir.pats[hir.patElems[p].pat].pos;
      }
      case ParentKind.VarInit: {
        const d = parentOfExpr.value;
        if (hir.pats[hir.varDecls[d].pat].kind.kind === PatKindTag.Ident) return hir.pats[hir.varDecls[d].pat].pos;
        return null;
      }
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        if (exprIdIsSome(parent)) {
          // On the right of any operator.
          const kind = hir.exprs[parent].kind;
          let left: ExprId;
          if (kind.kind === ExprKindTag.Binary && kind.right === e) left = kind.left;
          else if (kind.kind === ExprKindTag.Assign && kind.value === e) left = kind.target;
          else return null;
          // `{ a = e }` is a `ShorthandPropertyAssignment`.
          if (isParenthesized(hir, left) || this.isShorthandPropertyAssignment(hir, parent)) return null;
          const exprKind = fileInCheckedKind(hir, left);
          switch (exprKind.kind) {
            case ExprKindTag.Ident:
              return hir.exprs[left].pos;
            case ExprKindTag.Dot:
              return fileInNamePos(hir, left);
            case ExprKindTag.Index: {
              const index = exprKind.index;
              // `IsStringOrNumericLiteralLike(SkipParentheses(argument))`
              const kind = hir.exprs[index].kind;
              if (kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.Number) return hir.exprs[index].pos;
              if (kind.kind === ExprKindTag.Template) {
                if (kind.exprs.isEmpty()) return hir.exprs[index].pos;
              }
              return null;
            }
            default:
              return null;
          }
          break;
        }
        return null;
      }
      default:
        return null;
    }
  }

  /**
   * True if `checkSourceFile` never reaches the expression, because it's unreferenced or it's
   * one of `uncheckedExprs`. A pass over all of a file's expressions must skip it.
   */
  isUnchecked(this: Pinned<BoundInInArena>, e: usize): boolean {
    if (this.parentOfExpr(e >>> 0).kind === ParentKind.None) return true;
    const list = this.uncheckedExprs;
    const all: Lasting<u32[]> = list !== null ? list.all() : [];
    const key = e >>> 0;
    return !(searchBy(all, x => exprIdCmp(x, key)) instanceof ThrownUsize);
  }

  /** Same for a type node. */
  isUncheckedType(this: Pinned<BoundInInArena>, node: usize): boolean {
    if (scopeIdIsNone(this.typeScope[node])) return true;
    const list = this.uncheckedTypes;
    const all: Lasting<u32[]> = list !== null ? list.all() : [];
    const key = node >>> 0;
    return !(searchBy(all, x => typeNodeIdCmp(x, key)) instanceof ThrownUsize);
  }

  /** `IsInstantiatedModule` */
  isInstantiatedModule(this: Pinned<BoundInInArena>, m: ModuleId, preserveConstEnums: boolean): boolean {
    "use inline";
    const list = this.moduleInstanceState;
    const moduleInstanceState = (list !== null ? list.all() : [])[m];
    switch (moduleInstanceState) {
      case ModuleInstanceState.NonInstantiated:
        return false;
      case ModuleInstanceState.Instantiated:
        return true;
      default:
        return preserveConstEnums;
    }
  }

  /** True if the file has a `typeof x` type. */
  hasTypeQueries(this: Pinned<BoundInInArena>): boolean {
    "use inline";
    const list = this.typeQueryOperands;
    return (list !== null ? list.all() : []).length !== 0;
  }

  /** `IsInTypeQuery`: the type of `e` is queried, but `e` isn't read. */
  isInTypeQuery(this: Pinned<BoundInInArena>, e: ExprId): boolean {
    "use inline";
    return this.hasTypeQueries() && this.isTypeQueryOperand(e);
  }

  isTypeQueryOperand(this: Pinned<BoundInInArena>, e: ExprId): boolean {
    "use noinline";
    const operands = this.typeQueryOperands;
    const all: Lasting<u32[]> = operands !== null ? operands.all() : [];
    return !(searchBy(all, it => exprIdCmp(it, e)) instanceof ThrownUsize);
  }

  /** True if `e` is `arguments` and refers to the arguments object. */
  isArgumentsObject(this: Pinned<BoundInInArena>, e: ExprId): boolean {
    "use inline";
    const list = this.argumentsObjects;
    const all: Lasting<u32[]> = list !== null ? list.all() : [];
    return !(searchBy(all, x => exprIdCmp(x, e)) instanceof ThrownUsize);
  }

  /**
   * True if the binder treated `e` as declaring a property of a function, a class or an object
   * literal (`node.Symbol != nil`). That includes a key that isn't a property name, as in
   * `f[a + b] = value`.
   */
  isExpandoDeclaration(this: Pinned<BoundInInArena>, e: ExprId): boolean {
    "use inline";
    const list = this.expandoDeclarations;
    const all: Lasting<u32[]> = list !== null ? list.all() : [];
    return !(searchBy(all, x => exprIdCmp(x, e)) instanceof ThrownUsize);
  }

  /**
   * `symbolTable["__computed"]`, which every `this[k] = v` of one table declares, so its
   * `ValueDeclaration` is the first of them. Here each one has its own symbol, so this maps
   * `symbol` to the first one's.
   */
  computedSymbolInTable(this: Pinned<BoundInInArena>, symbol: SymbolId): SymbolId {
    const list = this.computedSymbols;
    const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
    const result: [u32, u32] | null = all.find(item => item[1] === symbol) ?? null;
    if (result === null) return symbol;
    const table = result[0];
    const computedSymbols = this.computedSymbols;
    const all2: Lasting<[u32, u32][]> = computedSymbols !== null ? computedSymbols.all() : [];
    const first: [u32, u32] | null = all2.find(item => item[0] === table) ?? null;
    return first !== null ? first[1] : symbol;
  }

  /**
   * `node.Symbol`, or `NONE` for the declaration kinds it isn't stored for. None of those has a
   * local symbol.
   */
  symbolOfDeclaration(this: Pinned<BoundInInArena>, decl: Decl): SymbolId {
    let it: PatId;
    switch (decl.kind) {
      case DeclKind.Var:
        it = decl.value;
        break;
      case DeclKind.Param:
        it = decl.value;
        break;
      case DeclKind.Require:
        it = decl.value;
        break;
      case DeclKind.Fn: {
        const it = decl.value;
        return this.fnSymbol[it];
      }
      case DeclKind.Class: {
        const it = decl.value;
        return this.classSymbol[it];
      }
      case DeclKind.Interface: {
        const it = decl.value;
        return this.interfaceSymbol[it];
      }
      case DeclKind.Alias: {
        const it = decl.value;
        return this.aliasSymbol[it];
      }
      case DeclKind.Enum: {
        const it = decl.value;
        const list = this.enumSymbol;
        return (list !== null ? list.all() : [])[it];
      }
      case DeclKind.EnumMember: {
        const it = decl.value;
        const list = this.enumMemberSymbol;
        return (list !== null ? list.all() : [])[it];
      }
      case DeclKind.Module: {
        const it = decl.value;
        const list = this.moduleSymbol;
        return (list !== null ? list.all() : [])[it];
      }
      case DeclKind.TypeParam: {
        const it = decl.value;
        return this.typeParamSymbol[it];
      }
      case DeclKind.Expando:
        return this.symbolOfExpr(decl.value);
      case DeclKind.ObjectLiteral:
        return this.symbolOfExpr(decl.value);
      case DeclKind.ThisProperty:
        return this.symbolOfExpr(decl.value);
      case DeclKind.Member: {
        const it = decl.value;
        return this.memberSymbol[it];
      }
      case DeclKind.ParameterProperty:
      case DeclKind.Property:
        return arenaFewMapGet<Decl, SymbolId>(this.propertySymbol, decl, declCmp) ?? SYMBOL_ID_NONE;
      default:
        return SYMBOL_ID_NONE;
    }
    return this.patSymbol[it];
  }

  /** `node.Symbol` of the function-like `f`. */
  symbolOfFunction(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, f: FnId): SymbolId {
    const data = hir.data(hir.node<FnId>(f, fnIdToNode));
    const decl: Decl =
      data.kind === NodeDataKind.Member
        ? { kind: DeclKind.Member, value: data.value }
        : data.kind === NodeDataKind.Prop
          ? { kind: DeclKind.Property, value: data.value }
          : { kind: DeclKind.Fn, value: f };
    return this.symbolOfDeclaration(decl);
  }

  /**
   * The scope where `FindAncestor` from `decl` starts: the scope that a file, a module or a
   * namespace creates, or the enclosing scope of any other declaration. `NONE` if the binder
   * didn't reach it or it's an assignment.
   */
  scopeOfDeclaration(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, decl: Decl): ScopeId {
    matched: {
      let pat: PatId;
      let it: ImportId;
      arm2: {
        switch (decl.kind) {
          case DeclKind.File:
          case DeclKind.CommonJsVariable:
            return 0;
          case DeclKind.Module: {
            const it = decl.value;
            const list = this.moduleScope;
            return (list !== null ? list.all() : [])[it];
          }
          case DeclKind.Var:
            pat = decl.value;
            break;
          case DeclKind.Param:
            pat = decl.value;
            break;
          case DeclKind.Require:
            pat = decl.value;
            break;
          case DeclKind.Fn: {
            const it = decl.value;
            const created = this.fns[it].scope;
            const created2 = created < this.scopes.length ? this.scopes[created] : null;
            return created2 !== null ? created2.parent : SCOPE_ID_NONE;
          }
          case DeclKind.Class: {
            const it = decl.value;
            const created = this.classScope[it];
            const created2 = created < this.scopes.length ? this.scopes[created] : null;
            return created2 !== null ? created2.parent : SCOPE_ID_NONE;
          }
          case DeclKind.Interface: {
            const it = decl.value;
            const created = this.interfaceScope[it];
            const created2 = created < this.scopes.length ? this.scopes[created] : null;
            return created2 !== null ? created2.parent : SCOPE_ID_NONE;
          }
          case DeclKind.Alias: {
            const it = decl.value;
            const created = this.aliasScope[it];
            const created2 = created < this.scopes.length ? this.scopes[created] : null;
            return created2 !== null ? created2.parent : SCOPE_ID_NONE;
          }
          case DeclKind.Enum: {
            const it = decl.value;
            const list = this.enumScope;
            const created = (list !== null ? list.all() : [])[it];
            const created2 = created < this.scopes.length ? this.scopes[created] : null;
            return created2 !== null ? created2.parent : SCOPE_ID_NONE;
          }
          case DeclKind.EnumMember: {
            const it = decl.value;
            const list = this.enumScope;
            const all: Lasting<u32[]> = list !== null ? list.all() : [];
            const enumMemberOwner = this.enumMemberOwner;
            const at = (enumMemberOwner !== null ? enumMemberOwner.all() : [])[it];
            const owner: ScopeId | null = at < all.length ? all[at] : null;
            return owner ?? SCOPE_ID_NONE;
          }
          case DeclKind.TypeParam: {
            const it = decl.value;
            return this.typeParamScope[it];
          }
          case DeclKind.ImportDefault:
            it = decl.value;
            break arm2;
          case DeclKind.ImportNamespace:
            it = decl.value;
            break arm2;
          case DeclKind.ImportSpec: {
            const it = decl.value;
            return this.importScope[hir.importSpecs[it].import_];
          }
          case DeclKind.ImportEquals: {
            const it = decl.value;
            const list = this.importEqualsScope;
            return (list !== null ? list.all() : [])[it];
          }
          case DeclKind.ExportSpec: {
            const it = decl.value;
            return this.exportScope[hir.exportSpecs[it].export_];
          }
          case DeclKind.ExportStarAs:
            return this.scopeOfStmt(decl.value);
          case DeclKind.ExportExpr:
            return this.scopeOfStmt(decl.value);
          case DeclKind.UmdGlobal:
            return this.scopeOfStmt(decl.value);
          case DeclKind.ModuleExports:
          case DeclKind.ExportsProperty:
          case DeclKind.Expando:
          case DeclKind.ObjectLiteral:
          case DeclKind.ThisProperty:
          case DeclKind.Property:
            return SCOPE_ID_NONE;
          case DeclKind.Member: {
            const it = decl.value;
            return this.memberScope[it];
          }
          case DeclKind.ParameterProperty: {
            const it = decl.value;
            return this.fns[this.paramFn[it]].scope;
          }
          case DeclKind.TypeLiteral: {
            const it = decl.value;
            return this.typeScope[it];
          }
        }
        let root: PatId = pat;
        for (;;) {
          const item = this.patParent[root];
          switch (item.kind) {
            case PatParentKind.Prop:
              root = item.first;
              break;
            case PatParentKind.Elem:
              root = item.first;
              break;
            case PatParentKind.Var: {
              const it = item.value;
              return this.scopeOfStmt(this.varStmt[it]);
            }
            case PatParentKind.Param: {
              const it = item.value;
              const at = this.paramFn[it];
              const function_ = at < this.fns.length ? this.fns[at] : null;
              return function_ !== null ? function_.scope : SCOPE_ID_NONE;
            }
            case PatParentKind.None:
              return SCOPE_ID_NONE;
          }
        }
        break matched;
      }
      return this.importScope[it];
    }
  }

  /** `ExportSymbol` of the local symbol named `name` in `scope`. */
  exportSymbolOfLocal(this: Pinned<BoundInInArena>, scope: ScopeId, name: SemaAtom): SymbolId {
    const local = this.lookup(this.scopes[scope].locals, name);
    if (local !== null) return this.symbol(local).exportSymbol;
    return SYMBOL_ID_NONE;
  }

  lookup(this: Pinned<BoundInInArena>, table: TableId, name: SemaAtom): SymbolId | null {
    const entries = this.entriesToScan(table);
    if (entries !== null) {
      let found: [u32, u32] | null = null;
      for (const entry of entries) {
        if (entry[0] === name) {
          found = entry;
          break;
        }
      }
      return found !== null ? found[1] : null;
    }
    return this.lookupInLargeTable(table, name);
  }

  lookupInLargeTable(this: Pinned<BoundInInArena>, table: TableId, name: SemaAtom): SymbolId | null {
    "use noinline";
    const largeTables = this.largeTables;
    const hashMap = largeTables.kind === FixedMapKind.Arena ? largeTables.value : largeTables.value;
    const entryIndex = hashMap.get_2([table, name]);
    if (entryIndex === null) return null;
    return this.entries[entryIndex][1];
  }

  isShared(this: Pinned<BoundInInArena>, flow: FlowId): boolean {
    "use inline";
    const at = Math.trunc(flow / 64);
    const word = at < this.flowShared.length ? this.flowShared[at] : null;
    return word !== null && ((word >> u64(flow % 64)) & 1n) !== 0n;
  }

  edges(this: Pinned<BoundInInArena>, start: u32, len: u32): Lasting<FlowId[]> {
    "use inline";
    return subarray(this.flowEdges, start, (start + len) >>> 0);
  }

  /**
   * True if a walk of `flow` can hit `MAX_FLOW_DEPTH`. `>=` allows for the one extra condition node that
   * `checkIfExpressionRefinesParameter` makes up.
   */
  canReachFlowDepthLimit(this: Pinned<BoundInInArena>): boolean {
    return this.flowDepth >= MAX_FLOW_DEPTH;
  }

  /** True if a reference's type can depend on which references were checked before it. */
  hasTypesThatDependOnOrder(this: Pinned<BoundInInArena>): boolean {
    return this.canReachFlowDepthLimit() || this.hasLoopTypesThatDependOnOrder;
  }

  /**
   * The scope where `NameResolver.Resolve` can start its lookup of `name` from `scope`. If no
   * scope in between declares the name, that's the nearest enclosing scope whose symbol has
   * exports (which may come from other files), or the file scope. Only valid when `lookup` is
   * `getSymbol`.
   */
  scopeToResolveFrom(this: Pinned<BoundInInArena>, scope: ScopeId, name: SemaAtom): ScopeId {
    if (this.nestedNames.length !== 0) {
      const [word, bit] = bitOfNestedName(this.nestedNames.length, name);
      if ((this.nestedNames[word] & bit) !== 0n) return scope;
    }
    while (scopeIdIsSome(scope)) {
      const s = this.scopes[scope];
      if (symbolIdIsSome(s.symbol) || scopeIdIsNone(s.parent)) break;
      scope = s.parent;
    }
    return scope;
  }

  /**
   * `NameResolver.Resolve` at a class or an interface reached from a static member
   * (`IsStatic(lastLocation)`), at `KindComputedPropertyName` and at
   * `KindExpressionWithTypeArguments`. Returns an error code and the scope of the enclosing
   * class or interface. A search that has reached `scope` ends with that error if `r.lookup`
   * finds a type parameter among the returned scope's locals.
   */
  typeParameterOutOfReach(this: Pinned<BoundInInArena>, scope: ScopeId): [u32, ScopeId] | null {
    const s = this.scopes[scope];
    const kind = s.kind;
    let code: u32;
    switch (kind.kind) {
      case ScopeKindTag.StaticMember:
        code = 2302;
        break;
      case ScopeKindTag.ComputedName:
        code = 2467;
        break;
      case ScopeKindTag.BaseExpression:
        code = 2562;
        break;
      default:
        return null;
    }
    return [code, s.parent];
  }

  /**
   * `NameResolver.Resolve`, `case KindPropertyDeclaration`: returns
   * `propertyWithInvalidInitializer` if a lookup for `meaning` that has reached `scope` must
   * record one there, along with the error that `checkAndReportErrorForInvalidInitializer`
   * reports for it. The lookup continues, and returns nil at the end if it has a
   * `nameNotFoundMessage`.
   */
  propertyWithInvalidInitializer(this: Pinned<BoundInInArena>, scope: ScopeId, name: SemaAtom, meaning: SymFlags): [u32, MemberId] | null {
    const kind = this.scopes[scope].kind;
    let code: u32;
    let property: u32;
    let constructor_: u32;
    if (kind.kind === ScopeKindTag.PropertyDeclaration) {
      const { first: property2, second: constructor } = kind;
      code = 2301;
      property = property2;
      constructor_ = constructor;
    } else if (kind.kind === ScopeKindTag.PropertyType) {
      const { first: property2, second: constructor } = kind;
      code = 2844;
      property = property2;
      constructor_ = constructor;
    } else {
      return null;
    }
    const locals = this.scopes[this.fns[constructor_].scope].locals;
    const local = this.lookup(locals, name);
    if (local === null) return null;
    return (meaning & this.symbol(local).flags & SYM_FLAGS_VALUE) !== 0 ? [code, property] : null;
  }

  /**
   * `NameResolver.Resolve`: true if a lookup of the variable `arguments` from `scope` that finds
   * no declaration ends at `argumentsSymbol`, which isn't in any table.
   */
  isInFunctionWithArguments(this: Pinned<BoundInInArena>, hir: Pinned<FileInInArena>, scope: ScopeId): boolean {
    while (scopeIdIsSome(scope)) {
      const s = this.scopes[scope];
      const kind = s.kind;
      if (kind.kind === ScopeKindTag.Fn || kind.kind === ScopeKindTag.FunctionName) {
        if (this.hasArguments(hir, kind.value)) return true;
      }
      scope = s.parent;
    }
    return false;
  }

  /**
   * Returns the same side tables for a program that shares the file with other programs. The long lists are shared,
   * not copied. The program writes to the symbols, so they're copied to `arena`, like everything else.
   */
  share(this: Pinned<BoundInInArena>): Pinned<BoundInInArena> {
    const { ranOutOfStack: x, isUnbound: x2, isBoundInPart: x3 } = this;
    const copyIn = pinned(this.symbols.copyIn());
    const largeTables = this.largeTables;
    const hashMap: Pinned<HashbrownMapHashMap<[TableId, SemaAtom], u32, typeof OfTableIdAndAtomAtom>> =
      largeTables.kind === FixedMapKind.Arena ? largeTables.value : largeTables.value;
    const fixedMap: FixedMap = { kind: FixedMapKind.Shared, value: hashMap };
    const { fileSymbol: x4, exportStars: list } = this;
    const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
    const exportStars = arenaFewFromIterIn(all);
    const ambientModules = this.ambientModules;
    const all2: Lasting<[u32, u32, boolean][]> = ambientModules !== null ? ambientModules.all() : [];
    const fromIter = arenaFewFromIterIn(all2);
    const patternAmbientModules = this.patternAmbientModules;
    const all3: Lasting<[u32, u32][]> = patternAmbientModules !== null ? patternAmbientModules.all() : [];
    const iterIn = arenaFewFromIterIn(all3);
    const globalAugmentations = this.globalAugmentations;
    const all4: Lasting<u32[]> = globalAugmentations !== null ? globalAugmentations.all() : [];
    const symbolIds = arenaFewFromIterIn(all4);
    const redeclarations = this.redeclarations;
    const redeclarations2: Lasting<Redeclaration[]> = redeclarations !== null ? redeclarations.all() : [];
    const fromIterIn2 = arenaFewFromIterIn(redeclarations2);
    const umdGlobals = this.umdGlobals;
    const all5: Lasting<[u32, u32][]> = umdGlobals !== null ? umdGlobals.all() : [];
    const atoms = arenaFewFromIterIn(all5);
    const moduleAugmentations = this.moduleAugmentations;
    const all6: Lasting<u32[]> = moduleAugmentations !== null ? moduleAugmentations.all() : [];
    const fromIterIn3 = arenaFewFromIterIn(all6);
    const ambientSpecifiers = this.ambientSpecifiers;
    const all7: Lasting<u32[]> = ambientSpecifiers !== null ? ambientSpecifiers.all() : [];
    const fromIterIn4 = arenaFewFromIterIn(all7);
    const commonjsIndicator = this.commonjsIndicator;
    const moduleExportsProperty = this.moduleExportsProperty;
    const shared = pinned(this.exprSymbol.shared());
    const shared2 = pinned(this.exprFlow.shared());
    const shared3 = pinned(this.stmtScope.shared());
    const thisInTypeLiteral = copyOfFewMap(this.thisInTypeLiteral, u32Cmp);
    const propertySymbol = copyOfFewMap(this.propertySymbol, declCmp);
    const enumScope = this.enumScope;
    const all8: Lasting<u32[]> = enumScope !== null ? enumScope.all() : [];
    const scopeIds = arenaFewFromIterIn(all8);
    const moduleScope = this.moduleScope;
    const all9: Lasting<u32[]> = moduleScope !== null ? moduleScope.all() : [];
    const fromIterIn5 = arenaFewFromIterIn(all9);
    const enumSymbol = this.enumSymbol;
    const all10: Lasting<u32[]> = enumSymbol !== null ? enumSymbol.all() : [];
    const fromIterIn6 = arenaFewFromIterIn(all10);
    const enumMemberSymbol = this.enumMemberSymbol;
    const all11: Lasting<u32[]> = enumMemberSymbol !== null ? enumMemberSymbol.all() : [];
    const fromIterIn7 = arenaFewFromIterIn(all11);
    const enumMemberOwner = this.enumMemberOwner;
    const all12: Lasting<u32[]> = enumMemberOwner !== null ? enumMemberOwner.all() : [];
    const enumIds = arenaFewFromIterIn(all12);
    const moduleSymbol = this.moduleSymbol;
    const all13: Lasting<u32[]> = moduleSymbol !== null ? moduleSymbol.all() : [];
    const fromIterIn8 = arenaFewFromIterIn(all13);
    const moduleInstanceState = this.moduleInstanceState;
    const moduleInstanceStates: Lasting<ModuleInstanceState[]> = moduleInstanceState !== null ? moduleInstanceState.all() : [];
    const fromIterIn9 = arenaFewFromIterIn(moduleInstanceStates);
    const assignmentPatterns = this.assignmentPatterns;
    const all14: Lasting<u32[]> = assignmentPatterns !== null ? assignmentPatterns.all() : [];
    const exprIds = arenaFewFromIterIn(all14);
    const { listsAssignmentPatterns: x5, typeQueryOperands: list2 } = this;
    const all15: Lasting<u32[]> = list2 !== null ? list2.all() : [];
    const typeQueryOperands = arenaFewFromIterIn(all15);
    const uncheckedExprs = this.uncheckedExprs;
    const all16: Lasting<u32[]> = uncheckedExprs !== null ? uncheckedExprs.all() : [];
    const fromIterIn10 = arenaFewFromIterIn(all16);
    const uncheckedTypes = this.uncheckedTypes;
    const all17: Lasting<u32[]> = uncheckedTypes !== null ? uncheckedTypes.all() : [];
    const typeNodeIds = arenaFewFromIterIn(all17);
    const inferPositions = this.inferPositions;
    const inferPositions2: Lasting<[u32, InferPosition][]> = inferPositions !== null ? inferPositions.all() : [];
    const typeParamIds = arenaFewFromIterIn(inferPositions2);
    const expandoDeclarations = this.expandoDeclarations;
    const all18: Lasting<u32[]> = expandoDeclarations !== null ? expandoDeclarations.all() : [];
    const fromIterIn11 = arenaFewFromIterIn(all18);
    const computedSymbols = this.computedSymbols;
    const all19: Lasting<[u32, u32][]> = computedSymbols !== null ? computedSymbols.all() : [];
    const tableIds = arenaFewFromIterIn(all19);
    const shared4 = pinned(this.stmtFlow.shared());
    const hoistedVars = this.hoistedVars;
    const all20: Lasting<[u32, u32][]> = hoistedVars !== null ? hoistedVars.all() : [];
    const patIds = arenaFewFromIterIn(all20);
    const rejectedDecorators = this.rejectedDecorators;
    const all21: Lasting<u32[]> = rejectedDecorators !== null ? rejectedDecorators.all() : [];
    const fromIterIn12 = arenaFewFromIterIn(all21);
    const unusedLabels = this.unusedLabels;
    const all22: Lasting<u32[]> = unusedLabels !== null ? unusedLabels.all() : [];
    const stmtIds = arenaFewFromIterIn(all22);
    const importEqualsScope = this.importEqualsScope;
    const all23: Lasting<u32[]> = importEqualsScope !== null ? importEqualsScope.all() : [];
    const fromIterIn13 = arenaFewFromIterIn(all23);
    const exprScope = copyOfFewMap(this.exprScope, u32Cmp);
    const privateClass = copyOfFewMap(this.privateClass, u32Cmp);
    const list3 = this.privateNamesOutsideClassBodies;
    const decls: Lasting<[Decl, u32][]> = list3 !== null ? list3.all() : [];
    const privateNamesOutsideClassBodies = arenaFewFromIterIn(decls);
    const classesOfPrivateNames = this.classesOfPrivateNames;
    const all24: Lasting<u32[]> = classesOfPrivateNames !== null ? classesOfPrivateNames.all() : [];
    const classIds = arenaFewFromIterIn(all24);
    const argumentsObjects = this.argumentsObjects;
    const all25: Lasting<u32[]> = argumentsObjects !== null ? argumentsObjects.all() : [];
    const fromIterIn14 = arenaFewFromIterIn(all25);
    const identifiersInParameters = this.identifiersInParameters;
    const all26: Lasting<[u32, u32][]> = identifiersInParameters !== null ? identifiersInParameters.all() : [];
    const fromIterIn15 = arenaFewFromIterIn(all26);
    const jsdocParamErrors = this.jsdocParamErrors;
    const all27: Lasting<u32[]> = jsdocParamErrors !== null ? jsdocParamErrors.all() : [];
    const fromIterIn16 = arenaFewFromIterIn(all27);
    const list4 = this.namesResolvedForArguments;
    const all28: Lasting<[u32, u32, u32][]> = list4 !== null ? list4.all() : [];
    const namesResolvedForArguments = arenaFewFromIterIn(all28);
    const { flowDepth, hasLoopTypesThatDependOnOrder } = this;
    const runtime = this.runtime.share();
    return new BoundInInArena(
      ListBlock.default(),
      /* ranOutOfStack */ x,
      /* isUnbound */ x2,
      /* isBoundInPart */ x3,
      /* symbols */ copyIn.moved(),
      this.scopes,
      this.tables,
      this.entries,
      /* largeTables */ fixedMap,
      this.nestedNames,
      this.ids,
      /* fileSymbol */ x4,
      exportStars,
      /* ambientModules */ fromIter,
      /* patternAmbientModules */ iterIn,
      /* globalAugmentations */ symbolIds,
      /* redeclarations */ fromIterIn2,
      /* umdGlobals */ atoms,
      this.specifiers,
      /* moduleAugmentations */ fromIterIn3,
      /* ambientSpecifiers */ fromIterIn4,
      commonjsIndicator,
      moduleExportsProperty,
      /* exprSymbol */ shared.moved(),
      this.exprParent,
      /* exprFlow */ shared2.moved(),
      this.stmtParent,
      /* stmtScope */ shared3.moved(),
      this.typeScope,
      this.typeByAlias,
      thisInTypeLiteral,
      this.patParent,
      this.patSymbol,
      this.propOwner,
      this.memberSymbol,
      propertySymbol,
      this.memberOwner,
      this.memberScope,
      this.paramFn,
      this.typeParamSymbol,
      this.typeParamScope,
      this.fns,
      this.requiresScopeChange,
      this.fnSymbol,
      this.classSymbol,
      this.classOwner,
      this.classScope,
      this.interfaceSymbol,
      this.interfaceScope,
      this.interfaceContainsThis,
      /* enumScope */ scopeIds,
      /* moduleScope */ fromIterIn5,
      this.aliasSymbol,
      this.aliasScope,
      /* enumSymbol */ fromIterIn6,
      /* enumMemberSymbol */ fromIterIn7,
      /* enumMemberOwner */ enumIds,
      /* moduleSymbol */ fromIterIn8,
      /* moduleInstanceState */ fromIterIn9,
      this.varStmt,
      this.assignments,
      typeQueryOperands,
      /* assignmentPatterns */ exprIds,
      /* listsAssignmentPatterns */ x5,
      /* uncheckedExprs */ fromIterIn10,
      /* uncheckedTypes */ typeNodeIds,
      /* inferPositions */ typeParamIds,
      /* expandoDeclarations */ fromIterIn11,
      /* computedSymbols */ tableIds,
      this.caseStmt,
      /* stmtFlow */ shared4.moved(),
      this.caseFallthrough,
      /* hoistedVars */ patIds,
      /* rejectedDecorators */ fromIterIn12,
      /* unusedLabels */ stmtIds,
      this.importScope,
      /* importEqualsScope */ fromIterIn13,
      this.exportScope,
      exprScope,
      privateClass,
      privateNamesOutsideClassBodies,
      /* classesOfPrivateNames */ classIds,
      this.freeIdents,
      this.aliasIdents,
      /* argumentsObjects */ fromIterIn14,
      /* identifiersInParameters */ fromIterIn15,
      /* jsdocParamErrors */ fromIterIn16,
      namesResolvedForArguments,
      this.flow,
      this.flowEdges,
      this.flowShared,
      flowDepth,
      hasLoopTypesThatDependOnOrder,
      this.exprKinds,
      this.exprKindCounts,
      this.kindCounts,
      runtime.moved(),
    );
  }

  /** Frees the long lists, which is most of the tables, and leaves them empty. */
  freeLongLists(this: Pinned<BoundInInArena>): void {
    this.scopes = [];
    this.tables = [];
    this.entries = [];
    this.nestedNames = [];
    this.ids = [];
    this.specifiers = [];
    this.exprParent = [];
    this.stmtParent = [];
    this.typeScope = [];
    this.typeByAlias = [];
    this.patParent = [];
    this.patSymbol = [];
    this.propOwner = [];
    this.memberSymbol = [];
    this.memberOwner = [];
    this.memberScope = [];
    this.paramFn = [];
    this.typeParamSymbol = [];
    this.typeParamScope = [];
    this.fns = [];
    this.requiresScopeChange = [];
    this.fnSymbol = [];
    this.classSymbol = [];
    this.classOwner = [];
    this.classScope = [];
    this.interfaceSymbol = [];
    this.interfaceScope = [];
    this.interfaceContainsThis = [];
    this.aliasSymbol = [];
    this.aliasScope = [];
    this.varStmt = [];
    this.assignments = [];
    this.caseStmt = [];
    this.caseFallthrough = [];
    this.importScope = [];
    this.exportScope = [];
    this.freeIdents = [];
    this.aliasIdents = [];
    this.flow = [];
    this.flowEdges = [];
    this.flowShared = [];
    this.exprKinds = fixedDefault();
    this.exprKindCounts = [];
    this.kindCounts = [];
    this.exprSymbol.become(Narrow.default<SymbolId>());
    this.exprFlow.become(Narrow.default<FlowId>());
    this.stmtScope.become(Narrow.default<ScopeId>());
    this.stmtFlow.become(Narrow.default<FlowId>());
    this.block.become(ListBlock.default());
  }

  /** The side tables of a file without nodes. */
  static emptyIn(): Pinned<BoundInInArena> {
    const scopes: Lasting<Scope[]> = [];
    const tables: Lasting<[u32, u32][]> = [];
    const entries: Lasting<[SemaAtom, SymbolId][]> = [];
    const nestedNames: Lasting<u64[]> = [];
    const ids: Lasting<u32[]> = [];
    const specifiers: Lasting<SemaAtom[]> = [];
    const exprParent: Lasting<PackedParent[]> = [];
    const stmtParent: Lasting<PackedParent[]> = [];
    const typeScope: Lasting<ScopeId[]> = [];
    const typeByAlias: Lasting<boolean[]> = [];
    const patParent: Lasting<PatParent[]> = [];
    const patSymbol: Lasting<SymbolId[]> = [];
    const propOwner: Lasting<ExprId[]> = [];
    const memberSymbol: Lasting<SymbolId[]> = [];
    const memberOwner: Lasting<MemberOwner[]> = [];
    const memberScope: Lasting<ScopeId[]> = [];
    const paramFn: Lasting<FnId[]> = [];
    const typeParamSymbol: Lasting<SymbolId[]> = [];
    const typeParamScope: Lasting<ScopeId[]> = [];
    const fns: Lasting<FnInfo[]> = [];
    const requiresScopeChange: Lasting<boolean[]> = [];
    const fnSymbol: Lasting<SymbolId[]> = [];
    const classSymbol: Lasting<SymbolId[]> = [];
    const classOwner: Lasting<ClassOwner[]> = [];
    const classScope: Lasting<ScopeId[]> = [];
    const interfaceSymbol: Lasting<SymbolId[]> = [];
    const interfaceScope: Lasting<ScopeId[]> = [];
    const interfaceContainsThis: Lasting<boolean[]> = [];
    const aliasSymbol: Lasting<SymbolId[]> = [];
    const aliasScope: Lasting<ScopeId[]> = [];
    const varStmt: Lasting<StmtId[]> = [];
    const assignments: Lasting<[SymbolId, ExprId][]> = [];
    const caseStmt: Lasting<StmtId[]> = [];
    const caseFallthrough: Lasting<FlowId[]> = [];
    const importScope: Lasting<ScopeId[]> = [];
    const exportScope: Lasting<ScopeId[]> = [];
    const freeIdents: Lasting<[ExprId, ScopeId][]> = [];
    const aliasIdents: Lasting<[ExprId, ScopeId][]> = [];
    const flow: Lasting<Flow[]> = [];
    const flowEdges: Lasting<FlowId[]> = [];
    const flowShared: Lasting<u64[]> = [];
    const exprKinds = fixedDefault();
    const exprKindCounts: Lasting<u32[]> = [];
    const kindCounts: Lasting<u32[]> = [];
    const symbols = pinned(SYMBOLS_of([]));
    const largeTables: FixedMap = {
      kind: FixedMapKind.Arena,
      value: HashbrownMapHashMap.withCapacityAndHasherIn<[TableId, SemaAtom], u32, typeof OfTableIdAndAtomAtom>(0, OfTableIdAndAtomAtom),
    };
    const fileSymbol = symbolIdDefault();
    const exportStars = null;
    const ambientModules = null;
    const patternAmbientModules = null;
    const globalAugmentations = null;
    const redeclarations = null;
    const umdGlobals = null;
    const moduleAugmentations = null;
    const ambientSpecifiers = null;
    const moduleExportsProperty = symbolIdDefault();
    const enumScope = null;
    const moduleScope = null;
    const enumSymbol = null;
    const enumMemberSymbol = null;
    const enumMemberOwner = null;
    const moduleSymbol = null;
    const moduleInstanceState = null;
    const typeQueryOperands = null;
    const assignmentPatterns = null;
    const uncheckedExprs = null;
    const uncheckedTypes = null;
    const inferPositions = null;
    const expandoDeclarations = null;
    const computedSymbols = null;
    const hoistedVars = null;
    const rejectedDecorators = null;
    const unusedLabels = null;
    const importEqualsScope = null;
    const privateNamesOutsideClassBodies = null;
    const classesOfPrivateNames = null;
    const argumentsObjects = null;
    const identifiersInParameters = null;
    const jsdocParamErrors = null;
    const namesResolvedForArguments = null;
    return new BoundInInArena(
      ListBlock.default(),
      /* ranOutOfStack */ false,
      /* isUnbound */ false,
      /* isBoundInPart */ false,
      symbols.moved(),
      scopes,
      tables,
      entries,
      largeTables,
      nestedNames,
      ids,
      fileSymbol,
      exportStars,
      ambientModules,
      patternAmbientModules,
      globalAugmentations,
      redeclarations,
      umdGlobals,
      specifiers,
      moduleAugmentations,
      ambientSpecifiers,
      /* commonjsIndicator */ null,
      moduleExportsProperty,
      /* exprSymbol */ Narrow.default(),
      exprParent,
      /* exprFlow */ Narrow.default(),
      stmtParent,
      /* stmtScope */ Narrow.default(),
      typeScope,
      typeByAlias,
      /* thisInTypeLiteral */ null,
      patParent,
      patSymbol,
      propOwner,
      memberSymbol,
      /* propertySymbol */ null,
      memberOwner,
      memberScope,
      paramFn,
      typeParamSymbol,
      typeParamScope,
      fns,
      requiresScopeChange,
      fnSymbol,
      classSymbol,
      classOwner,
      classScope,
      interfaceSymbol,
      interfaceScope,
      interfaceContainsThis,
      enumScope,
      moduleScope,
      aliasSymbol,
      aliasScope,
      enumSymbol,
      enumMemberSymbol,
      enumMemberOwner,
      moduleSymbol,
      moduleInstanceState,
      varStmt,
      assignments,
      typeQueryOperands,
      assignmentPatterns,
      /* listsAssignmentPatterns */ false,
      uncheckedExprs,
      uncheckedTypes,
      inferPositions,
      expandoDeclarations,
      computedSymbols,
      caseStmt,
      /* stmtFlow */ Narrow.default(),
      caseFallthrough,
      hoistedVars,
      rejectedDecorators,
      unusedLabels,
      importScope,
      importEqualsScope,
      exportScope,
      /* exprScope */ null,
      /* privateClass */ null,
      privateNamesOutsideClassBodies,
      classesOfPrivateNames,
      freeIdents,
      aliasIdents,
      argumentsObjects,
      identifiersInParameters,
      jsdocParamErrors,
      namesResolvedForArguments,
      flow,
      flowEdges,
      flowShared,
      /* flowDepth */ 0,
      /* hasLoopTypesThatDependOnOrder */ false,
      exprKinds,
      exprKindCounts,
      kindCounts,
      RuntimeBindingsIn.default(),
    );
  }

  /** In place of the side tables of a module that is bound once a file that is read refers to it. */
  static unboundIn(specifiers: Pinned<Vec<SemaAtom>>): Pinned<BoundInInArena> {
    const block = pinned(ListBlock.default());
    const on = shelves();
    const base = BoundInInArena.emptyIn();
    const specifiers2 = block.take(on.words, specifiers);
    return new BoundInInArena(
      block.moved(),
      base.ranOutOfStack,
      /* isUnbound */ true,
      base.isBoundInPart,
      base.symbols.moved(),
      base.scopes,
      base.tables,
      base.entries,
      base.largeTables,
      base.nestedNames,
      base.ids,
      base.fileSymbol,
      base.exportStars,
      base.ambientModules,
      base.patternAmbientModules,
      base.globalAugmentations,
      base.redeclarations,
      base.umdGlobals,
      specifiers2,
      base.moduleAugmentations,
      base.ambientSpecifiers,
      base.commonjsIndicator,
      base.moduleExportsProperty,
      base.exprSymbol.moved(),
      base.exprParent,
      base.exprFlow.moved(),
      base.stmtParent,
      base.stmtScope.moved(),
      base.typeScope,
      base.typeByAlias,
      base.thisInTypeLiteral,
      base.patParent,
      base.patSymbol,
      base.propOwner,
      base.memberSymbol,
      base.propertySymbol,
      base.memberOwner,
      base.memberScope,
      base.paramFn,
      base.typeParamSymbol,
      base.typeParamScope,
      base.fns,
      base.requiresScopeChange,
      base.fnSymbol,
      base.classSymbol,
      base.classOwner,
      base.classScope,
      base.interfaceSymbol,
      base.interfaceScope,
      base.interfaceContainsThis,
      base.enumScope,
      base.moduleScope,
      base.aliasSymbol,
      base.aliasScope,
      base.enumSymbol,
      base.enumMemberSymbol,
      base.enumMemberOwner,
      base.moduleSymbol,
      base.moduleInstanceState,
      base.varStmt,
      base.assignments,
      base.typeQueryOperands,
      base.assignmentPatterns,
      base.listsAssignmentPatterns,
      base.uncheckedExprs,
      base.uncheckedTypes,
      base.inferPositions,
      base.expandoDeclarations,
      base.computedSymbols,
      base.caseStmt,
      base.stmtFlow.moved(),
      base.caseFallthrough,
      base.hoistedVars,
      base.rejectedDecorators,
      base.unusedLabels,
      base.importScope,
      base.importEqualsScope,
      base.exportScope,
      base.exprScope,
      base.privateClass,
      base.privateNamesOutsideClassBodies,
      base.classesOfPrivateNames,
      base.freeIdents,
      base.aliasIdents,
      base.argumentsObjects,
      base.identifiersInParameters,
      base.jsdocParamErrors,
      base.namesResolvedForArguments,
      base.flow,
      base.flowEdges,
      base.flowShared,
      base.flowDepth,
      base.hasLoopTypesThatDependOnOrder,
      base.exprKinds,
      base.exprKindCounts,
      base.kindCounts,
      base.runtime.moved(),
    );
  }
}

/** Start of the counts indexed by `StmtTag`. */
export const STMTS: usize = 0;

/** Start of the counts indexed by `TypeTag`. */
export const TYPES: usize = STMTS + STMT_TAG_COUNT;

/** Start of the counts indexed by `PatTag`. */
export const PATS: usize = TYPES + TYPE_TAG_COUNT;

/**
 * Counts each `init` of a `For` and each `left` of a `ForIn` or `ForOf` that's a
 * `StmtKind.Expr`.
 */
export const EXPRESSION_LOOP_HEADS: usize = PATS + PAT_TAG_COUNT;

/** Counts the patterns whose `patParent` is `PatParent.None`. */
export const PATS_WITHOUT_PARENT: usize = EXPRESSION_LOOP_HEADS + 1;

export const LEN: usize = PATS_WITHOUT_PARENT + 1;

/** See `BoundIn::exprKinds`. */
export const NOT_REACHED: u8 = 255;

export const UNREACHABLE: FlowId = 0;

/**
 * The text of `PropertyNameOrName()` of the binding element whose name is `pat`, or `NONE` if
 * that's neither an identifier nor a string literal.
 */
function propertyNameOrName(hir: Pinned<FileInInArena>, pat: PatId, propertyName: PatProp | null): SemaAtom {
  if (propertyName === null || (propertyName !== null && propertyName.key.kind === PropKeyKind.None)) {
    const kind = hir.pats[pat].kind;
    if (kind.kind === PatKindTag.Ident) return kind.value;
    return ATOM_NONE;
  }
  if (propertyName !== null && propertyName.key.kind === PropKeyKind.Name && propertyName.nameKind === NameKind.StringLiteral) {
    // A bigint literal has this kind too.
    return propertyName.key.value;
  }
  if (propertyName !== null && propertyName.key.kind === PropKeyKind.Name && propertyName.nameKind === NameKind.Identifier) {
    const name = propertyName.key.value;
    const pos = propertyName.keyPos;
    if (!isBigintLiteralAt(hir, pos)) return name;
  }
  return ATOM_NONE;
}

const STEPS_WITHOUT_LOOKUP: u32 = 4;

/**
 * The last step of `GetAssignmentTarget`. Returns `ForInOrOf` if `s`, an expression statement whose parent is
 * `parent`, is the assignment target in the head of a `for`-`in` or `for`-`of`.
 */
function targetOfForInOrOf(hir: Pinned<FileInInArena>, parent: Parent, s: StmtId): AssignmentTarget | null {
  let holds: boolean = false;
  if (parent.kind === ParentKind.Stmt) {
    const l = parent.value;
    if (stmtIdIsSome(l)) {
      const kind = hir.stmts[l].kind;
      const holds2 =
        kind.kind === StmtKindTag.ForIn && kind.left === s ? true : kind.kind === StmtKindTag.ForOf && kind.left === s ? true : false;
      if (holds2) holds = true;
    }
  }
  return holds ? { kind: AssignmentTargetKind.ForInOrOf } : null;
}

/**
 * `isVariableDeclarationInitializedWithRequireHelper` in a JavaScript file, without
 * `allowAccessedRequire`: returns the module that `d` is initialized to.
 */
function moduleRequiredBy(hir: Pinned<FileInInArena>, d: VarDeclId): SemaAtom | null {
  const init = hir.varDecls[d].init;
  if (
    exprIdIsNone(init) ||
    isParenthesized(hir, init) ||
    typeNodeIdIsSome(hir.varDecls[d].ty) ||
    (hir.varDecls[d].flags & FLAGS_EXPORT) !== 0
  )
    return null;
  return requiredSpecifier(hir, init);
}

/** The word index and the bit for `name` in a `nestedNames` of `words` words. */
export function bitOfNestedName(words: usize, name: SemaAtom): [usize, u64] {
  "use inline";
  // Atoms are numbered sequentially, so Fibonacci hashing spreads them out.
  const hash: u64 = wrapU64(u64(name) * 0x9e3779b97f4a7c15n) >> 32n;
  return [int(hash >> 6n) & (words - 1), wrapU64(1n << (hash & 63n))];
}

function mapToArena(
  map: Pinned<HashMapHashMap<[TableId, SemaAtom], u32, typeof OfTableIdAndAtomAtom>>,
): HashbrownMapHashMap<[TableId, SemaAtom], u32, typeof OfTableIdAndAtomAtom> {
  const { places, keys, values } = map.rows;
  const exact = new HashbrownMapHashMap<[TableId, SemaAtom], u32, typeof OfTableIdAndAtomAtom>(
    places.compact(),
    vecOf(shelves().pairs.copy(keys.all())),
    vecOf(shelves().words.copy(values.all())),
    OfTableIdAndAtomAtom,
  );
  map.clear();
  return exact;
}

function fewMapToArena<K_, U extends { cmp(bindDecl: K_, other: K_): int; hashOne(self: K_): u64; eq(self: K_, other: K_): boolean }>(
  map: Pinned<HashMapHashMap<K_, u32, U>>,
): Pinned<Vec<[K_, u32]>> | null {
  const { keys, values } = map.rows;
  if (keys.length === 0) return null;
  const entries = pinned(roomy<[K_, u32]>(keys.length));
  for (let i = 0; i < keys.length; i++) entries.push([keys.room[i], values.room[i]]);
  map.clear();
  return arenaFewMapSortedIn(entries.all(), map.ofK.cmp);
}

function copyOfFewMap<K_, V>(map: Pinned<Vec<[K_, V]>> | null, cmp: (bindDecl: K_, other: K_) => int): Pinned<Vec<[K_, V]>> | null {
  const all: Lasting<[K_, V][]> = map !== null ? map.all() : [];
  const count = all.length;
  if (count === 0) return null;
  const vec = pinned(new Vec<[K_, V]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([item[0], item[1]]);
  return arenaFewMapSortedIn<K_, V>(vec.all(), cmp);
}

/** The compiler options `requiresScopeChangeWorker` reads. */
export class BindOptions implements Value {
  constructor(
    /** `GetEmitStandardClassFields` */
    readonly emitStandardClassFields: boolean,
    /** `GetEmitScriptTarget` is older than ES2020. */
    readonly beforeEs2020: boolean,
    readonly beforeEs2017: boolean,
    readonly runtime: RuntimeBindOptions | null,
  ) {}

  equals(bindOptions: BindOptions): boolean {
    return (
      this.emitStandardClassFields === bindOptions.emitStandardClassFields &&
      this.beforeEs2020 === bindOptions.beforeEs2020 &&
      this.beforeEs2017 === bindOptions.beforeEs2017 &&
      (this.runtime === null || bindOptions.runtime === null
        ? this.runtime === null && bindOptions.runtime === null
        : this.runtime.equals(bindOptions.runtime))
    );
  }

  static default(): BindOptions {
    return new BindOptions(/* emitStandardClassFields */ false, /* beforeEs2020 */ false, /* beforeEs2017 */ false, /* runtime */ null);
  }
}

/** `bindSourceFile` */
export function bind(file: Pinned<FileInInArena>, options: BindOptions, atoms: Intern): Pinned<BoundInInArena> {
  return bindBelowDefines(file, options, [], atoms);
}

/** `namesInPlace`: `--define MODE=mode`: the free name, and the name that stands in its place. That one is bound in the scope at hand, as if it were written there. */
export function bindBelowDefines(
  file: Pinned<FileInInArena>,
  options: BindOptions,
  namesInPlace: Lasting<PathInPlace[]>,
  atoms: Intern,
): Pinned<BoundInInArena> {
  "use inline";
  const buffers = takeBuffers();
  const borrower = buffers.b;
  const built = Binder.runIn(file, options, namesInPlace, atoms, buffers, shelves());
  const bound = built.moveToArena();
  shelves().endLoansToBinder(borrower);
  buffers.b = built;
  returnBuffers(buffers);
  return bound;
}

/** Takes the caches from the calling thread. */
export function threadCachesTake(): Pinned<Buffers> | null {
  "use inline";
  return threadCachesInstall(null);
}

/** Installs the caches on the calling thread. Returns the previous ones. */
function threadCachesInstall(self: Pinned<Buffers> | null): Pinned<Buffers> | null {
  "use inline";
  return replaceBuffers(self);
}

/**
 * The lists of the last file bound on this thread, so that the next file can reuse their capacity.
 * They're returned to the thread when this is dropped.
 */
export class Recycled implements Value {
  constructor(public value: Pinned<Buffers> | null) {}

  static forCurrentThread(): Recycled {
    holdScraps();
    return new Recycled(takeBuffers());
  }

  buffers(this: Pinned<Recycled>): Pinned<Buffers> {
    if (this.value === null) this.value = Buffers.default();
    return this.value;
  }

  drop(this: Pinned<Recycled>): void {
    "use inline";
    const buffers = this.value;
    this.value = null;
    if (buffers !== null) returnBuffers(buffers);
  }

  [Symbol.dispose](this: Pinned<Recycled>): void {
    "use inline";
    this.drop();
    releaseScraps();
  }
}

/**
 * `bind` for a linter that has no checker. It computes each node's parent and where each
 * function returns and yields. Nothing is declared or resolved. The result lives in `recycled`
 * until the next file is bound there, so little is allocated after the first few files.
 *
 * Fills in everything `bindForFormatIn` does, plus `enclosing`, `returns` and `yields` in
 * `fns` (`yields` in a different order than `bind`'s), and `exprKinds`, `exprKindCounts` and
 * `kindCounts`, which only this function fills in. The few files that need the binder get the
 * full result of `bind`.
 */
export function bindForLintIn(
  file: Pinned<FileInInArena>,
  options: BindOptions,
  atoms: Intern,
  recycled: Pinned<Recycled>,
): BoundInGrowable {
  if (fillIn(file, recycled.buffers().b)) return recycled.buffers().b;
  return fallBackToBinder(file, options, atoms, recycled);
}

/** Runs `bind` and stores the result in `recycled`. */
export function fallBackToBinder(
  file: Pinned<FileInInArena>,
  options: BindOptions,
  atoms: Intern,
  recycled: Pinned<Recycled>,
): BoundInGrowable {
  "use inline";
  const buffers = recycled.buffers();
  buffers.b = Binder.run(file, options, atoms);
  return buffers.b;
}

export class ThrownSymFlags implements Value {
  constructor(readonly error: u32) {}
}

export class OfBindDecl {
  static hashOne(self: Decl): u64 {
    "use inline";
    return partsHashOne<Decl>(self, declHash_126);
  }

  static eq(self: Decl, other: Decl): boolean {
    "use inline";
    return bindDeclEqPartialEq(self, other);
  }

  static cmp(bindDecl: Decl, other: Decl): int {
    "use inline";
    return declCmp(bindDecl, other);
  }
}

export class OfBindScopeId {
  static hashOne(self: ScopeId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfFlowId {
  static hashOne(self: FlowId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfSymbolId {
  static hashOne(self: SymbolId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}
