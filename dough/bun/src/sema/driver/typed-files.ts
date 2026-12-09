"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, stripSuffix, stripSuffixBytes, trimAscii } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  cut,
  endsWith,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isSame,
  isText,
  kept,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, holdsFor, orNull, orderOf, unreachable } from "../../../rust/core.ts";
import { Formatter, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { maxI64, usizeOf } from "../../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, lastPositionFrom, with5 } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import {
  Vec,
  filled,
  madeTimes,
  mappedList,
  partitionPoint,
  pinned,
  reversePart,
  searchBy,
  sortPart,
  vecCopied,
  vecOf,
} from "../../../rust/vec.ts";
import { ch, i64, int, letters, subarray, wrapI64, wrapU64 } from "dough";
import { Level, levelAddF, levelGte, levelLt } from "../../ast/op.ts";
import {
  type SplitIterator,
  containsChar,
  immutableLastIndexOfChar,
  indexOfAny,
  indexOfCharUsize,
  split,
} from "../../bun-core/string/immutable.ts";
import { optionU32Cmp, u32AndReverseU32CmpOrd2, u32AndTypedFilesOrderAndUsizeCmpOrd2, u32Cmp } from "../../common/answers.ts";
import {
  OfBuf,
  OfBytes4,
  OfBytesAndBytes,
  OfTypedFilesPlaceAndU32AndU32,
  OfTypedFilesShapeAndU32AndU32,
  OfU32,
  OfU32AndU323,
  OfUsize,
  OfUsizeAndBytes3,
  OfUsizeAndU323,
} from "../../common/manuals.ts";
import { IS_TYPESCRIPT_PATH_TABLE } from "../../common/tables.ts";
import { cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap, Values } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter as SetIter } from "../../model/std/collections/hash/set.ts";
import { Interner, atomIsSome } from "../atom.ts";
import type { Checker } from "../check/flow.ts";
import { checkerHir } from "../check/index.ts";
import {
  servicesNodeChild,
  servicesNodeKind,
  servicesNodeParent,
  servicesNodeSpan,
  servicesNodeText,
  servicesResolveModuleName,
  servicesSignatureFromDeclaration,
  withServices_ModuleTypesFn,
} from "../check/services.ts";
import { servicesSymbolAtLocation } from "../check/services/symbol-at-location.ts";
import type { Services } from "../check/services/symbols.ts";
import { servicesTypeAtLocation } from "../check/services/type-at-location.ts";
import { servicesTypeFlags, servicesTypeToString } from "../check/services/types.ts";
import {
  Child,
  NodeRef,
  SYMBOL_FLAGS_ALIAS,
  SYMBOL_FLAGS_ENUM,
  SYMBOL_FLAGS_TYPE,
  SymbolOp,
  type SymbolRef,
  SymbolTable,
  TYPE_FLAGS_BIG_INT_LITERAL,
  TYPE_FLAGS_ENUM_LITERAL,
  TYPE_FLAGS_INTRINSIC,
  TYPE_FLAGS_NUMBER_LITERAL,
  TYPE_FLAGS_STRING_LITERAL,
  TYPE_FLAGS_UNIQUE_ES_SYMBOL,
  TYPE_FORMAT_FLAGS_DEFAULT,
  TYPE_FORMAT_FLAGS_NO_TRUNCATION,
} from "../check/services/vocabulary.ts";
import { computeEcmaLineStarts, skipTrivia, skipTriviaBack, tokenEnd } from "../check/spans.ts";
import { findConfigOfPackage } from "../config.ts";
import { Disk, DiskAsHost, fromNative, parseJsonObject, toNative } from "./host.ts";
import type { Diagnostic as DriverDiagnostic } from "./index.ts";
import {
  BinOp,
  type Call,
  type CallId,
  Chain,
  type Class,
  type CommentDirective,
  type Diagnostic as SemaHirDiagnostic,
  EXPR_ID_NONE,
  type Enum,
  type Expr,
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_CONST,
  FLAGS_DEFAULT,
  FLAGS_DEFINITE,
  FLAGS_EXPORT,
  FLAGS_OPTIONAL,
  FLAGS_OVERRIDE,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_REST,
  FLAGS_STATIC,
  FLAGS_TYPE_ONLY,
  FileKind,
  type Flags,
  FnBodyKind,
  type FnId,
  FnKind,
  type Func,
  type IdList,
  type ImportSpecId,
  type Member,
  MemberKind,
  type Modifier,
  ModifierKindTag,
  type Module,
  ModuleNameKind,
  type Name,
  type NameId,
  NameKind,
  OfExprId,
  OfStmtId,
  type Param,
  type PatId,
  PatKindTag,
  type Prop,
  PropKeyKind,
  PropKind,
  type Span,
  type SpecifierUse,
  type Stmt,
  type StmtId,
  StmtKindTag,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  UnOp,
  type VarDecl,
  type VarDeclId,
  VarKind,
  enumMemberIdFrom,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInBranches,
  fileInFindModifier,
  fileInListAt,
  fileInModifierList,
  fileInModifiersToFlags,
  fileInNamePos,
  fileInParamModifiers,
  fileInStmtModifiers,
  fnIdSome,
  hasBody,
  importSpecIdFrom,
  memberIdFrom,
  modifierKindFlag,
  paramIdFrom,
  paramIdSome,
  parenthesesAround,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeNodeIdSome,
  typeParamIdFrom,
  varDeclIdFrom,
} from "../hir.ts";
import { fileInSkipTypeAssertions, fileInTypeAssertionOperand } from "../hir/expr-flags.ts";
import { type Json, jsonAsArray, jsonAsStr, jsonGet } from "../json.ts";
import { type FileInInArena, Kind, NODE_FILE, type Node, exprIdToNode, fnIdToNode, nameIdToNode, varDeclIdToNode } from "../node.ts";
import { summarizeAs } from "../parser/summarize.ts";
import type { FileId } from "../program.ts";
import { Dialect, type DynHost, ScriptKind, getRelativePathFromDirectory } from "../resolve.ts";
import { Session } from "../session.ts";
import { TYPE_ID_UNDEFINED } from "../types.ts";
import {
  sharedSort,
  sharedSortByKey,
  sharedSortUnstable7,
  sharedSortUnstable_UsizeAndUsizeAndVecU8,
  sharedSort_U32AndU32AndVecU8,
  sharedSort_UsizeAndStmtId,
} from "../util.ts";

const LEVEL_OF_OPERATOR_TABLE: Inline<Lasting<Level[]>, 26> = [
  15, 15, 16, 16, 16, 17, 14, 14, 14, 11, 9, 10, 13, 13, 13, 13, 12, 12, 12, 12, 13, 13, 8, 7, 6, 1,
];

function equalsTarget(target: Target, target2: Target): boolean {
  switch (target.kind) {
    case TargetKind.Declaration:
      return target2.kind === TargetKind.Declaration && isSame(target.path, target2.path) && isSame(target.name, target2.name);
    case TargetKind.Module:
      return target2.kind === TargetKind.Module && isSame(target.path, target2.path);
  }
}

export function placeEq(self: Place, other: Place): boolean {
  return self === other;
}

export function shapeEq(self: Shape, other: Shape): boolean {
  return self === other;
}

class Source implements Value {
  constructor(
    readonly path: Bytes,
    readonly text: Bytes,
  ) {}
}

export function placeHash_24(self: Place, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum Place {
  Binding,
  TypeParameters,
  ThisParameter,
  ReturnType,
  ClassKeyword,
  ClassTypeParameters,
  ExtendsTypeArguments,
  Implements,
  MemberStart,
  MemberName,
  MemberType,
  TypeArguments,
}

class Slot implements Value {
  constructor(
    readonly place: Place,
    readonly key: u32,
    readonly start: u32,
    readonly end: u32,
  ) {}

  static new(place: Place, key: u32, given: [u32, u32]): Slot {
    "use inline";
    const [start, end] = given;
    return new Slot(place, key, start, end);
  }
}

function levelOfOperator(op: BinOp): Level {
  return LEVEL_OF_OPERATOR_TABLE[op];
}

export function shapeHash_79(self: Shape, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum Shape {
  Leaf,
  Dot,
  Index,
  Call,
  New,
  Prefix,
  Postfix,
  Binary,
  Conditional,
}

class CastChain implements Value {
  constructor(
    readonly operand: ExprId,
    readonly outermost: ExprId,
    readonly casts: Pinned<Vec<ExprId>>,
  ) {}
}

class Context implements Value {
  constructor(
    readonly required: Pinned<Vec<Level>>,
    readonly parent: Pinned<Vec<ExprId>>,
    readonly isBeforeOperator: Pinned<Vec<boolean>>,
  ) {}
}

class Syntax implements Value {
  constructor(
    readonly file: Pinned<FileInInArena>,
    readonly text: Bytes,
  ) {}

  afterTrivia(at: u32): u32 {
    return skipTrivia(this.text, at) >>> 0;
  }

  beforeTrivia(at: u32): u32 {
    return skipTriviaBack(this.text, at) >>> 0;
  }

  byte(at: u32): u8 {
    return at < this.text.length ? this.text[at] : 0;
  }

  tokenEnd(at: u32): u32 {
    return tokenEnd(this.text, at, false) >>> 0;
  }

  parentheses(expr: ExprId): Lasting<[ExprId, u32, u32][]> {
    "use inline";
    return parenthesesAround(this.file, expr);
  }

  outerSpan(expr: ExprId): [u32, u32] {
    const all = this.parentheses(expr);
    if (all.length > 0) {
      const start = all[all.length - 1][1];
      const end = all[all.length - 1][2];
      return [start, end];
    }
    return [this.file.exprs[expr].pos, this.file.exprs[expr].end];
  }

  typeSpan(node: TypeNodeId): [u32, u32] {
    let start: u32 = this.file.types[node].pos;
    let end: u32 = this.file.types[node].end;
    for (;;) {
      const before = this.beforeTrivia(start);
      const after = this.afterTrivia(end);
      if (before === 0 || this.byte((before - 1) >>> 0) !== ch("(") || this.byte(after) !== ch(")")) return [start, end];
      start = (before - 1) >>> 0;
      end = (after + 1) >>> 0;
    }
  }

  angleBrackets(firstStart: u32, lastEnd: u32): [u32, u32] {
    const open = Math.max(this.beforeTrivia(firstStart) - 1, 0);
    let close: u32 = this.afterTrivia(lastEnd);
    if (this.byte(close) === ch(",")) close = this.afterTrivia((close + 1) >>> 0);
    return [open, (close + 1) >>> 0];
  }

  typeParametersSpan(list: Span<TypeParamId>): [u32, u32] | null {
    const fromStart = list.start;
    const end = (list.start + list.len) >>> 0;
    if (fromStart >= end) return null;
    const listFrom = list.start;
    const end2 = (list.start + list.len) >>> 0;
    if (listFrom >= end2) return null;
    const first = typeParamIdFrom(fromStart);
    const last = typeParamIdFrom(end2 - 1 - 0);
    return this.angleBrackets(this.file.typeParams[first].start, this.file.typeParams[last].end);
  }

  typeArgumentsSpan(list: IdList<TypeNodeId>): [u32, u32] | null {
    const range = list.range();
    const all = this.file.ids;
    const [from, to] = range;
    let nodes = subarray(all, from, to);
    const left = nodes;
    if (left.length > 0) nodes = subarray(left, 1);
    if (left.length === 0) return null;
    const first = left[0];
    const left2 = nodes;
    if (left2.length > 0) nodes = subarray(left2, 0, left2.length - 1);
    const last = left2.length > 0 ? left2[left2.length - 1] : first;
    return this.angleBrackets(this.typeSpan(first)[0], this.typeSpan(last)[1]);
  }

  firstIdentifier(pattern: PatId): u32 | null {
    if (pattern >= this.file.pats.length) return null;
    const node = this.file.pats[pattern];
    const kind = node.kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return null;
      case PatKindTag.Ident:
        return node.pos;
      case PatKindTag.Object: {
        const properties = kind.value;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        let found: u32 | null = null;
        for (let i = from; i < end; i++) {
          const firstIdentifier2 = this.firstIdentifier(this.file.patProps[patPropIdFrom(i)].value);
          if (firstIdentifier2 !== null) {
            found = firstIdentifier2;
            break;
          }
        }
        return found;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        let found: u32 | null = null;
        for (let i = from; i < end; i++) {
          const firstIdentifier2 = this.firstIdentifier(this.file.patElems[patElemIdFrom(i)].pat);
          if (firstIdentifier2 !== null) {
            found = firstIdentifier2;
            break;
          }
        }
        return found;
      }
    }
    unreachable();
  }

  bodyStart(function_: FnId): u32 | null {
    const bodies = this.file.bodyStarts;
    const result = searchBy(bodies, x => {
      return orderOf(x[0], function_);
    });
    return !(result instanceof ThrownUsize) ? bodies[result][1] : null;
  }

  static hasJavascript(function_: Func): boolean {
    "use inline";
    return function_.kind !== FnKind.StaticBlock && hasBody(function_);
  }

  openParenthesis(function_: Func): u32 | null {
    if (function_.kind !== FnKind.Arrow) return function_.anchor;
    let at: u32 = function_.start;
    if ((function_.flags & FLAGS_ASYNC) !== 0) at = this.afterTrivia((at + 5) >>> 0);
    const typeParametersSpan = this.typeParametersSpan(function_.typeParams);
    if (typeParametersSpan !== null) {
      const end = typeParametersSpan[1];
      at = this.afterTrivia(end);
    }
    return this.byte(at) === ch("(") ? at : null;
  }

  static functionKey(function_: Func): u32 {
    "use inline";
    if (function_.kind === FnKind.Arrow) return function_.start;
    return function_.anchor;
  }

  bindingSlot(pattern: PatId, annotation: TypeNodeId, isOptional: boolean): Slot | null {
    const key = this.firstIdentifier(pattern);
    if (key === null) return null;
    const start = this.file.pats[pattern].end;
    const annotation2 = typeNodeIdSome(annotation);
    const end =
      annotation2 !== null
        ? this.typeSpan(annotation2)[1]
        : annotation2 === null && isOptional && this.byte(this.afterTrivia(start)) === ch("?")
          ? (this.afterTrivia(start) + 1) >>> 0
          : start;
    return Slot.new(Place.Binding, key, [start, end]);
  }

  functionSlots(id: FnId, slots: Pinned<Vec<Slot>>): void {
    const function_ = this.file.fns[id];
    const open = this.openParenthesis(function_);
    if (!(open !== null && Syntax.hasJavascript(function_))) return;
    const key = Syntax.functionKey(function_);
    const [start, end]: [u32, u32] = this.typeParametersSpan(function_.typeParams) ?? [open, open];
    slots.push(Slot.new(Place.TypeParameters, key, [start, end]));
    const this_ = paramIdSome(function_.thisParam);
    let start2: u32;
    let end2: u32;
    if (this_ !== null) {
      const this2 = this.file.params[this_];
      const end = (function_.params.start + function_.params.len) >>> 0;
      const fromStart = function_.params.start;
      const end3 = (function_.params.start + function_.params.len) >>> 0;
      let end4: u32;
      if (fromStart < end3) {
        const next = paramIdFrom(fromStart);
        end4 = this.file.params[next].pos;
      } else {
        const typeNodeId = typeNodeIdSome(this2.ty);
        end4 = typeNodeId !== null ? this.typeSpan(typeNodeId)[1] : this.file.pats[this2.pat].end;
      }
      start2 = this2.pos;
      end2 = end4;
    } else {
      start2 = (open + 1) >>> 0;
      end2 = (open + 1) >>> 0;
    }
    slots.push(Slot.new(Place.ThisParameter, key, [start2, end2]));
    const annotation = typeNodeIdSome(function_.ret);
    let start3: u32;
    let end3: u32;
    if (annotation !== null) {
      const [start, end]: [u32, u32] = this.typeSpan(annotation);
      const colon = Math.max(this.beforeTrivia(start) - 1, 0);
      start3 = this.beforeTrivia(colon);
      end3 = end;
    } else {
      const behind = function_.kind === FnKind.Arrow ? function_.anchor : this.bodyStart(id);
      if (behind === null) return;
      const close = this.beforeTrivia(behind);
      start3 = close;
      end3 = close;
    }
    if (start3 > 0 && this.byte((start3 - 1) >>> 0) === ch(")")) slots.push(Slot.new(Place.ReturnType, key, [start3, end3]));
  }

  modifierEnd(modifier: Modifier): u32 {
    "use inline";
    const kind = modifier.kind;
    if (kind.kind === ModifierKindTag.Keyword) return this.tokenEnd(modifier.pos);
    const expression = kind.value;
    return this.outerSpan(expression)[1];
  }

  classKeyword(class_: Pinned<Class>): u32 {
    const all = fileInModifierList(this.file, class_.modifiers);
    const last = all.length > 0 ? all[all.length - 1] : null;
    return last !== null ? this.afterTrivia(this.modifierEnd(last)) : class_.start;
  }

  classBodyPos(class_: Pinned<Class>): u32 {
    let at: u32 = atomIsSome(class_.name) ? this.tokenEnd(class_.namePos) : this.tokenEnd(this.classKeyword(class_));
    const typeParametersSpan = this.typeParametersSpan(class_.typeParams);
    at = typeParametersSpan !== null ? typeParametersSpan[1] : at;
    if (exprIdIsSome(class_.extends_)) {
      at = this.outerSpan(class_.extends_)[1];
      const typeArgumentsSpan = this.typeArgumentsSpan(class_.extendsArgs);
      at = typeArgumentsSpan !== null ? typeArgumentsSpan[1] : at;
    }
    const range = class_.otherExtends.range();
    const ids = this.file.ids;
    const [rangeFrom, to] = range;
    at = rangeFrom < to ? Math.max(this.outerSpan(exprIdFrom(ids[to - 1 - 0]))[1], at) : at;
    const idLists: Lasting<IdList<TypeNodeId>[]> = [class_.implements_, class_.otherImplements];
    for (const list of idLists) {
      const range = list.range();
      const ids = this.file.ids;
      const [rangeFrom, to] = range;
      at = rangeFrom < to ? Math.max(this.typeSpan(typeNodeIdFrom(ids[to - 1 - 0]))[1], at) : at;
    }
    at = this.afterTrivia(at);
    while (at < this.text.length && this.byte(at) !== ch("{")) at = this.afterTrivia(Math.max(this.tokenEnd(at), (at + 1) >>> 0));
    return at;
  }

  classSlots(class_: Pinned<Class>, slots: Pinned<Vec<Slot>>): void {
    const key = this.classBodyPos(class_);
    const keyword = this.classKeyword(class_);
    const at = fileInFindModifier(this.file, class_.modifiers, FLAGS_ABSTRACT);
    let start: u32;
    let end: u32;
    if (at !== null) {
      start = at;
      end = this.afterTrivia(this.tokenEnd(at));
    } else {
      start = keyword;
      end = keyword;
    }
    slots.push(Slot.new(Place.ClassKeyword, key, [start, end]));
    let at2: u32 = atomIsSome(class_.name) ? this.tokenEnd(class_.namePos) : this.tokenEnd(keyword);
    const [start2, end2]: [u32, u32] = this.typeParametersSpan(class_.typeParams) ?? [at2, at2];
    slots.push(Slot.new(Place.ClassTypeParameters, key, [start2, end2]));
    at2 = end2;
    if (exprIdIsSome(class_.extends_)) {
      at2 = this.outerSpan(class_.extends_)[1];
      const [start, end]: [u32, u32] = this.typeArgumentsSpan(class_.extendsArgs) ?? [at2, at2];
      slots.push(Slot.new(Place.ExtendsTypeArguments, key, [start, end]));
      at2 = end;
    }
    const range = class_.implements_.range();
    const ids = this.file.ids;
    const [rangeFrom, to] = range;
    const end3 = rangeFrom < to ? this.typeSpan(typeNodeIdFrom(ids[to - 1 - 0]))[1] : at2;
    slots.push(Slot.new(Place.Implements, key, [at2, end3]));
  }

  isTypeOnlyMember(member: Member): boolean {
    if (member.kind === MemberKind.IndexSignature || (member.flags & (FLAGS_AMBIENT | FLAGS_ABSTRACT)) !== 0) return true;
    const function_ = fnIdSome(member.func);
    return (
      function_ !== null && (member.kind as MemberKind) !== MemberKind.StaticBlock && this.file.fns[function_].body.kind === FnBodyKind.None
    );
  }

  memberNameEnd(member: Member): u32 {
    const key = member.key;
    if (key.kind === PropKeyKind.Computed) {
      const expression = key.value;
      return (this.afterTrivia(this.outerSpan(expression)[1]) + 1) >>> 0;
    }
    if (this.byte(member.namePos) === ch("[")) {
      const inside = this.afterTrivia((member.namePos + 1) >>> 0);
      return (this.afterTrivia(this.tokenEnd(inside)) + 1) >>> 0;
    }
    return this.tokenEnd(member.namePos);
  }

  isInComputedKey(name: u32): boolean {
    while (name > 0) {
      const before = (this.beforeTrivia(name) - 1) >>> 0;
      const byte = this.byte(before);
      if (byte === ch("[")) return true;
      if (byte === ch(".")) {
        name = this.beforeTrivia(before);
        while (name > 0) {
          const x = this.byte((name - 1) >>> 0);
          if (!((x >= 97 && x <= 122) || (x >= 65 && x <= 90) || (x >= 48 && x <= 57) || x === 95 || x === 36 || x >= 128)) break;
          name = (name - 1) >>> 0;
        }
      } else {
        return false;
      }
    }
    return false;
  }

  memberKey(member: Member): u32 {
    if (this.byte(member.namePos) !== ch("[")) return member.namePos;
    let key: u32 = this.afterTrivia((member.namePos + 1) >>> 0);
    for (;;) {
      const dot = this.afterTrivia(this.tokenEnd(key));
      if (this.byte(dot) !== ch(".")) break;
      if (this.byte((dot + 1) >>> 0) === ch(".")) break;
      key = this.afterTrivia((dot + 1) >>> 0);
    }
    return key;
  }

  memberSlots(member: Member, slots: Pinned<Vec<Slot>>): void {
    if (member.kind === MemberKind.StaticBlock) return;
    const key = this.memberKey(member);
    const modifiers = fileInModifierList(this.file, member.modifiers);
    const all = pinned(new Vec<Modifier>());
    for (const modifier of modifiers) {
      if (modifier.kind.kind !== ModifierKindTag.Decorator) break;
      all.push(modifier);
    }
    const allModifiers = all.all();
    const first = 0 < allModifiers.length ? this.afterTrivia(this.modifierEnd(allModifiers[allModifiers.length - 1 - 0])) : member.start;
    const f = (flags: Flags): [u32, u32] | null => {
      const vec = pinned(new Vec<Modifier>());
      for (const modifier of modifiers) {
        const other = modifierKindFlag(modifier.kind);
        if (!((flags & other) >>> 0 === other && modifierKindFlag(modifier.kind) !== 0)) continue;
        vec.push(modifier);
      }
      let listed = vec.all();
      const left = listed;
      if (left.length > 0) listed = subarray(left, 1);
      if (left.length === 0) return null;
      const start = left[0];
      const left2 = listed;
      if (left2.length > 0) listed = subarray(left2, 0, left2.length - 1);
      const end = left2.length > 0 ? left2[left2.length - 1] : start;
      return [start.pos, this.afterTrivia(this.tokenEnd(end.pos))];
    };
    const [start, end]: [u32, u32] = f(FLAGS_PUBLIC | FLAGS_PRIVATE | FLAGS_PROTECTED) ?? [first, first];
    slots.push(Slot.new(Place.MemberStart, key, [start, end]));
    const at = fileInFindModifier(this.file, member.modifiers, FLAGS_STATIC);
    const behindStatic = at !== null ? this.afterTrivia(this.tokenEnd(at)) : end;
    const f2 = (flags: Flags): [u32, u32] | null => {
      const vec = pinned(new Vec<Modifier>());
      for (const modifier of modifiers) {
        const other = modifierKindFlag(modifier.kind);
        if (!((flags & other) >>> 0 === other && modifierKindFlag(modifier.kind) !== 0)) continue;
        vec.push(modifier);
      }
      let listed = vec.all();
      const left = listed;
      if (left.length > 0) listed = subarray(left, 1);
      if (left.length === 0) return null;
      const start = left[0];
      const left2 = listed;
      if (left2.length > 0) listed = subarray(left2, 0, left2.length - 1);
      const end = left2.length > 0 ? left2[left2.length - 1] : start;
      return [start.pos, this.afterTrivia(this.tokenEnd(end.pos))];
    };
    const [start2, end2]: [u32, u32] = f2(FLAGS_OVERRIDE | FLAGS_READONLY) ?? [behindStatic, behindStatic];
    slots.push(Slot.new(Place.MemberName, key, [start2, end2]));
    if ((member.kind as MemberKind) === MemberKind.Property) {
      const start = this.memberNameEnd(member);
      const mark = this.afterTrivia(start);
      const annotation = typeNodeIdSome(member.ty);
      let end: u32;
      if (annotation !== null) {
        end = this.typeSpan(annotation)[1];
      } else {
        done3: {
          if (annotation === null && (member.flags & (FLAGS_OPTIONAL | FLAGS_DEFINITE)) !== 0) {
            const byte = this.byte(mark);
            if (byte === 63 || byte === 33) {
              end = (mark + 1) >>> 0;
              break done3;
            }
          }
          end = start;
        }
      }
      slots.push(Slot.new(Place.MemberType, key, [start, end]));
    }
  }

  callSlot(expr: Expr): Slot | null {
    const kind = expr.kind;
    let call: Call;
    let key: u32;
    if (kind.kind === ExprKindTag.Call) {
      const call2 = kind.value;
      call = this.file.calls[call2];
      key = this.file.calls[call2].closePos;
    } else if (kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate) {
      const call2 = kind.value;
      call = this.file.calls[call2];
      key = expr.pos;
    } else {
      return null;
    }
    let at: u32 = this.outerSpan(call.callee)[1];
    if (call.chain === Chain.Start && startsWithText(cut(this.text, this.afterTrivia(at)), "?.")) at = (this.afterTrivia(at) + 2) >>> 0;
    const [start, end]: [u32, u32] = this.typeArgumentsSpan(fileInListAt(this.file, call.typeArgs)) ?? [at, at];
    return Slot.new(Place.TypeArguments, key, [start, end]);
  }

  slots(): Vec<Slot> {
    const file = this.file;
    const slots = pinned(new Vec<Slot>());
    for (const declaration of file.varDecls) {
      const bindingSlot = this.bindingSlot(declaration.pat, declaration.ty, false);
      if (bindingSlot !== null) slots.push(bindingSlot);
    }
    const fns = file.fns;
    const set = pinned(HashSet.default2<u32, typeof OfU32>(OfU32));
    for (const value of fns) {
      const value2 = paramIdSome(value.thisParam);
      if (value2 === null) continue;
      set.insert(value2);
    }
    const params = file.params;
    for (let index = 0; index < params.length; index++) {
      const parameter = params[index];
      if (!set.has(index >>> 0)) {
        const bindingSlot = this.bindingSlot(parameter.pat, parameter.ty, (parameter.flags & FLAGS_OPTIONAL) !== 0);
        if (bindingSlot !== null) slots.push(bindingSlot);
      }
    }
    const end = file.fns.length;
    for (let index = 0; index < end; index++) this.functionSlots(index, slots);
    for (const classe of file.classes) {
      this.classSlots(classe, slots);
      const from = classe.members.start;
      const end = (classe.members.start + classe.members.len) >>> 0;
      for (let i = from; i < end; i++) {
        const member = file.members[memberIdFrom(i)];
        if (this.isTypeOnlyMember(member)) continue;
        this.memberSlots(member, slots);
      }
    }
    for (const expr of file.exprs) {
      const callSlot = this.callSlot(expr);
      if (callSlot === null) continue;
      slots.push(callSlot);
    }
    return slots.moved();
  }

  isTypeOnlyStatement(id: StmtId): boolean {
    const file = this.file;
    const statement = this.file.stmts[id];
    const isAmbient = (fileInModifiersToFlags(file, fileInStmtModifiers(file, id)) & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT;
    const kind = statement.kind;
    switch (kind.kind) {
      case StmtKindTag.Interface:
      case StmtKindTag.TypeAlias:
      case StmtKindTag.ExportAsNamespace:
        return true;
      case StmtKindTag.Import: {
        const import_ = kind.value;
        return file.imports[import_].typeOnly;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        return file.exports[export_].typeOnly;
      }
      case StmtKindTag.ExportStar:
        return kind.typeOnly;
      case StmtKindTag.Fn: {
        const function_ = kind.value;
        return isAmbient || file.fns[function_].body.kind === FnBodyKind.None;
      }
      case StmtKindTag.Var:
      case StmtKindTag.Class:
      case StmtKindTag.Enum:
        return isAmbient;
      case StmtKindTag.Module: {
        const module = kind.value;
        if (isAmbient) return true;
        const list = file.modules;
        const moduleName = (list !== null ? list.all() : [])[module].name;
        if (moduleName.kind !== ModuleNameKind.Ident) return true;
        const modules = file.modules;
        const pair = (modules !== null ? modules.all() : [])[module].body.range();
        const all = file.ids;
        const [from, to] = pair;
        return allFrom(from, to, i => this.isTypeOnlyStatement(stmtIdFrom(all[i])));
      }
      case StmtKindTag.ImportEquals: {
        const import_ = kind.value;
        const list = file.importEquals;
        return ((list !== null ? list.all() : [])[import_].flags & FLAGS_TYPE_ONLY) >>> 0 === FLAGS_TYPE_ONLY;
      }
      default:
        return false;
    }
  }

  typeOnlyDeclarations(): Vec<[u32, u32]> {
    const file = this.file;
    const end = file.stmts.length;
    const all = pinned(new Vec<[u32, u32]>());
    for (let item = 0; item < end; item++) {
      if (!this.isTypeOnlyStatement(item >>> 0)) continue;
      all.push([file.stmts[item].start, file.stmts[item].loc.end]);
    }
    for (const classe of file.classes) {
      const from = classe.members.start;
      const end = (classe.members.start + classe.members.len) >>> 0;
      for (let i = from; i < end; i++) {
        const member = file.members[memberIdFrom(i)];
        if (!this.isTypeOnlyMember(member)) continue;
        all.push([member.start, member.loc.end]);
      }
    }
    return all.moved();
  }

  castTypeSpans(): Vec<[u32, u32]> {
    const all = this.file.exprs;
    const vec = pinned(new Vec<[u32, u32]>());
    for (const item of all) {
      const kind = item.kind;
      const x =
        kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies
          ? this.typeSpan(kind.ty)
          : kind.kind === ExprKindTag.Instantiation
            ? this.typeArgumentsSpan(fileInListAt(this.file, kind.typeArgs))
            : null;
      if (x === null) continue;
      vec.push(x);
    }
    return vec.moved();
  }

  typeRanges(): Vec<[u32, u32]> {
    const ranges = pinned(this.typeOnlyDeclarations());
    for (const item of this.slots().all()) {
      if (item.end <= item.start) continue;
      ranges.push([item.start, item.end]);
    }
    ranges.add(this.castTypeSpans().all());
    return typedFilesMerged(ranges);
  }

  statementLists(): Vec<IdList<StmtId>> {
    const file = this.file;
    const lists = pinned(vecOf([file.body]));
    for (const stmt of file.stmts) {
      const kind = stmt.kind;
      const idList = kind.kind === StmtKindTag.Block ? kind.value : null;
      if (idList === null) continue;
      lists.push(idList);
    }
    for (const fn of file.fns) {
      const body = fn.body;
      const idList = body.kind === FnBodyKind.Block ? body.value : null;
      if (idList === null) continue;
      lists.push(idList);
    }
    for (const case2 of file.cases) lists.push(case2.body);
    const end = file.stmts.length;
    for (let i = 0; i < end; i++) {
      const id = i >>> 0;
      const kind = file.stmts[id].kind;
      const idList =
        kind.kind === StmtKindTag.Module && !this.isTypeOnlyStatement(id)
          ? (file.modules !== null ? file.modules.all() : [])[kind.value].body
          : null;
      if (idList === null) continue;
      lists.push(idList);
    }
    return lists.moved();
  }

  typeArgumentsInExpressions(): Vec<u32> {
    const file = this.file;
    const all = file.exprs;
    const starts = pinned(new Vec<u32>());
    for (const item of all) {
      const kind = item.kind;
      const x =
        kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate
          ? file.calls[kind.value].typeArgs
          : kind.kind === ExprKindTag.Instantiation
            ? kind.typeArgs
            : null;
      if (x === null) continue;
      const f = (list: u32): u32 | null => {
        const typeArgumentsSpan = this.typeArgumentsSpan(fileInListAt(file, list));
        if (typeArgumentsSpan === null) return null;
        return typeArgumentsSpan[0];
      };
      const f2 = f(x);
      if (f2 === null) continue;
      starts.push(f2);
    }
    sortPart(starts.room, 0, starts.length, (x, y) => orderOf(x, y));
    return starts.moved();
  }

  comparisons(sortedOperators: Lasting<u32[]> | null): Vec<[u32, u32]> {
    const file = this.file;
    const end = file.exprs.length;
    const all = pinned(new Vec<[u32, u32]>());
    for (let item = 0; item < end; item++) {
      const f = (index: usize): [u32, u32] | null => {
        const expr = index >>> 0;
        const kind = file.exprs[expr].kind;
        if (kind.kind !== ExprKindTag.Binary) return null;
        const { op, left, right } = kind;
        const [start, end]: [u32, u32] = this.outerSpan(left);
        let isWanted: boolean;
        if (sortedOperators !== null) {
          const key = this.afterTrivia(end);
          isWanted = !(searchBy(sortedOperators, x => orderOf(x, key)) instanceof ThrownUsize);
        } else {
          isWanted = op === BinOp.Lt && this.parentheses(expr).length === 0;
        }
        return isWanted ? [start, this.outerSpan(right)[1]] : null;
      };
      const f2 = f(item);
      if (f2 === null) continue;
      all.push(f2);
    }
    return all.moved();
  }

  missingLineBreaks(): Vec<u32> {
    const file = this.file;
    const all = this.statementLists().all();
    const starts = pinned(new Vec<u32>());
    const count = all.length;
    const count2 = count + file.classes.length;
    for (let i = 0; i < count2; i++) {
      let spans: Pinned<Vec<[u32, u32]>>;
      if (i < count) {
        const range = all[i].range();
        const ids = file.ids;
        const [from, to] = range;
        const spans2 = pinned(new Vec<[u32, u32]>());
        spans2.reserve(Math.max(to - from, 0));
        for (let i2 = from; i2 < to; i2++) {
          const id = stmtIdFrom(ids[i2]);
          spans2.push([file.stmts[id].start, file.stmts[id].loc.end]);
        }
        spans = spans2;
      } else {
        const class_ = file.classes[i - count];
        const from = class_.members.start;
        const end = (class_.members.start + class_.members.len) >>> 0;
        const spans2 = pinned(new Vec<[u32, u32]>());
        spans2.reserve(Math.max(end - from, 0));
        for (let i2 = from; i2 < end; i2++) {
          const member = file.members[memberIdFrom(i2)];
          spans2.push([member.start, member.loc.end]);
        }
        spans = spans2;
      }
      const spansAll = spans.all();
      const all2 = spans.all();
      const count3 = Math.min(spansAll.length, all2.length - 1);
      const vec = pinned(new Vec<u32>());
      for (let i2 = 0; i2 < count3; i2++) {
        const before = spansAll[i2];
        const after = all2[1 + i2];
        const from = before[1];
        const to = after[0];
        const between = from <= to && to <= this.text.length ? cut(this.text, from, to) : null;
        if (!(between !== null && !containsChar(between, 10))) continue;
        vec.push(after[0]);
      }
      for (const item of vec.all()) starts.push(item);
    }
    sortPart(starts.room, 0, starts.length, (x, y) => orderOf(x, y));
    starts.dedup((x, y) => x === y);
    return starts.moved();
  }

  afterModifiers(id: StmtId): u32 {
    const statement = this.file.stmts[id];
    const all = fileInModifierList(this.file, fileInStmtModifiers(this.file, id));
    const last = all.length > 0 ? all[all.length - 1] : null;
    return last !== null ? this.afterTrivia(this.modifierEnd(last)) : statement.start;
  }

  withTrailingWhitespace(start: u32, end: u32): [u32, u32] {
    const all = this.text;
    let count = 0;
    for (let i = end; i < all.length; i++) {
      const byte = all[i];
      if (!(byte === 32 || byte === 9 || byte === 10 || byte === 13)) break;
      count++;
    }
    return [start, (end + (count >>> 0)) >>> 0];
  }

  children(expr: ExprId): Vec<ExprId> {
    const file = this.file;
    const kind = file.exprs[expr].kind;
    let call: CallId;
    switch (kind.kind) {
      case ExprKindTag.Dot:
        return vecOf<u32>([kind.obj]);
      case ExprKindTag.Index:
        return vecOf<u32>([kind.obj, kind.index]);
      case ExprKindTag.Call:
        call = kind.value;
        break;
      case ExprKindTag.New:
        call = kind.value;
        break;
      case ExprKindTag.TaggedTemplate:
        call = kind.value;
        break;
      case ExprKindTag.Unary:
        return vecOf<u32>([kind.operand]);
      case ExprKindTag.Await: {
        const operand = kind.value;
        return vecOf<u32>([operand]);
      }
      case ExprKindTag.Spread: {
        const operand = kind.value;
        return vecOf<u32>([operand]);
      }
      case ExprKindTag.Yield:
        return vecOf<u32>([kind.value]);
      case ExprKindTag.Binary:
        return vecOf<u32>([kind.left, kind.right]);
      case ExprKindTag.Assign:
        return vecOf<u32>([kind.target, kind.value]);
      case ExprKindTag.Cond: {
        const test = kind.test;
        const branches2 = fileInBranches(file, kind.branches);
        return vecOf<u32>([test, branches2.yes, branches2.no]);
      }
      case ExprKindTag.Template: {
        const range = kind.exprs.range();
        const all = file.ids;
        const [from, to] = range;
        const vec = pinned(new Vec<u32>());
        vec.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
        return vec.moved();
      }
      case ExprKindTag.Array: {
        const exprs = kind.value;
        const range = exprs.range();
        const all = file.ids;
        const [from, to] = range;
        const vec = pinned(new Vec<u32>());
        vec.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
        return vec.moved();
      }
      case ExprKindTag.ImportCall: {
        const exprs = kind.args;
        const range = exprs.range();
        const all = file.ids;
        const [from, to] = range;
        const vec = pinned(new Vec<u32>());
        vec.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
        return vec.moved();
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        const all = pinned(new Vec<u32>());
        all.reserve(Math.max(end - from, 0));
        for (let i = from; i < end; i++) all.push(file.props[propIdFrom(i)].value);
        return all.moved();
      }
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        const body = file.fns[function_].body;
        if (body.kind === FnBodyKind.Expr) {
          const body2 = body.value;
          return vecOf<u32>([body2]);
        }
        return new Vec<u32>();
      }
      default: {
        const assertionOperand = fileInTypeAssertionOperand(file, expr);
        const all: Lasting<u32[]> = assertionOperand !== null ? [assertionOperand] : [];
        return vecOf<u32>(all);
      }
    }
    const all: Lasting<u32[]> = [file.calls[call].callee];
    const range = file.calls[call].args.range();
    const ids = file.ids;
    const [from, to] = range;
    const vec = pinned(new Vec<u32>());
    vec.add(all);
    for (let i = from; i < to; i++) vec.push(exprIdFrom(ids[i]));
    return vec.moved();
  }

  parentLinks(): Vec<[ExprId, usize] | null> {
    const places = pinned(vecOf(filled<[u32, usize] | null>(this.file.exprs.length, null)));
    const end = this.file.exprs.length;
    for (let index = 0; index < end; index++) {
      const all = this.children(index).all();
      for (let place = 0; place < all.length; place++) {
        const child = all[place];
        if (child < places.length) places.room[child] = [index, place];
      }
    }
    return places.moved();
  }

  castChains(): Vec<CastChain> {
    const count = this.file.exprs.length;
    const isOperand = pinned(vecOf(filled(count, false)));
    for (let index = 0; index < count; index++) {
      const operand = fileInTypeAssertionOperand(this.file, index);
      if (operand !== null) isOperand.room[operand] = true;
    }
    const chains = pinned(new Vec<CastChain>());
    for (let index = 0; index < count; index++) {
      if (!!isOperand.room[index]) continue;
      const outermost = index >>> 0;
      const casts = pinned(new Vec<u32>());
      let operand: ExprId = outermost;
      for (;;) {
        const inner = fileInTypeAssertionOperand(this.file, operand);
        if (inner === null) break;
        casts.push(operand);
        operand = inner;
      }
      if (casts.length !== 0) {
        reversePart(casts.room, 0, casts.length);
        chains.push(new CastChain(operand, outermost, casts));
      }
    }
    return chains.moved();
  }

  level(expr: ExprId): Level {
    const kind = this.file.exprs[expr].kind;
    switch (kind.kind) {
      case ExprKindTag.Binary:
        return levelOfOperator(kind.op);
      case ExprKindTag.Assign:
        return Level.Assign;
      case ExprKindTag.Cond:
        return Level.Conditional;
      case ExprKindTag.Yield:
        return Level.Yield;
      case ExprKindTag.Spread:
        return Level.Comma;
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        if (this.file.fns[function_].kind === FnKind.Arrow) return Level.Assign;
        break;
      }
      case ExprKindTag.Unary:
        if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return Level.Postfix;
        return Level.Prefix;
      case ExprKindTag.Await:
        return Level.Prefix;
      case ExprKindTag.New: {
        const call = kind.value;
        if (this.file.calls[call].closePos === 0xffffffff) return Level.New;
        break;
      }
      case ExprKindTag.Call:
      case ExprKindTag.ImportCall:
        return Level.Call;
      case ExprKindTag.As:
      case ExprKindTag.Satisfies:
      case ExprKindTag.AsConst:
        return Level.Compare;
      case ExprKindTag.Instantiation:
        return Level.Postfix;
    }
    return Level.Member;
  }

  levelRequiredByCast(cast: ExprId): Level {
    "use inline";
    const kind = this.file.exprs[cast].kind;
    if (kind.kind === ExprKindTag.NonNull || kind.kind === ExprKindTag.Instantiation) return Level.Call;
    return Level.Compare;
  }

  context(): Context {
    const file = this.file;
    const count = file.exprs.length;
    const context = new Context(vecOf(filled(count, Level.Yield)), vecOf(filled(count, EXPR_ID_NONE)), vecOf(filled(count, false)));
    const all = file.exprs;
    for (let index = 0; index < all.length; index++) {
      const expr = all[index];
      const parent = index >>> 0;
      const kind = expr.kind;
      matched: {
        let call: CallId;
        switch (kind.kind) {
          case ExprKindTag.Dot: {
            const obj = kind.obj;
            if (obj < context.required.length) {
              context.required.room[obj] = Level.Call;
              context.parent.room[obj] = parent;
            }
            break matched;
          }
          case ExprKindTag.Index: {
            const { obj, index } = kind;
            if (obj < context.required.length) {
              context.required.room[obj] = Level.Call;
              context.parent.room[obj] = parent;
            }
            if (index < context.required.length) {
              context.required.room[index] = Level.Lowest;
              context.parent.room[index] = parent;
            }
            break matched;
          }
          case ExprKindTag.Call:
            call = kind.value;
            break;
          case ExprKindTag.TaggedTemplate:
            call = kind.value;
            break;
          case ExprKindTag.New: {
            const call = kind.value;
            const child = file.calls[call].callee;
            if (child < context.required.length) {
              context.required.room[child] = Level.Member;
              context.parent.room[child] = parent;
            }
            break matched;
          }
          case ExprKindTag.Unary: {
            if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
              const operand = kind.operand;
              if (operand < context.required.length) {
                context.required.room[operand] = Level.Postfix;
                context.parent.room[operand] = parent;
              }
              break matched;
            }
            const operand = kind.operand;
            if (operand < context.required.length) {
              context.required.room[operand] = Level.Prefix;
              context.parent.room[operand] = parent;
            }
            break matched;
          }
          case ExprKindTag.Await: {
            const operand = kind.value;
            if (operand < context.required.length) {
              context.required.room[operand] = Level.Prefix;
              context.parent.room[operand] = parent;
            }
            break matched;
          }
          case ExprKindTag.Binary: {
            if (kind.op === BinOp.Pow) {
              const { left, right } = kind;
              if (left < context.required.length) {
                context.required.room[left] = Level.Postfix;
                context.parent.room[left] = parent;
              }
              if (right < context.required.length) {
                context.required.room[right] = Level.Exponentiation;
                context.parent.room[right] = parent;
              }
              break matched;
            }
            const op = kind.op;
            const { left, right } = kind;
            const level = levelOfOperator(op);
            if (left < context.required.length) {
              context.required.room[left] = level;
              context.parent.room[left] = parent;
            }
            const level2 = levelAddF(levelOfOperator(op), 1);
            if (right < context.required.length) {
              context.required.room[right] = level2;
              context.parent.room[right] = parent;
            }
            break matched;
          }
          case ExprKindTag.Assign: {
            const { target, value } = kind;
            if (target < context.required.length) {
              context.required.room[target] = Level.Postfix;
              context.parent.room[target] = parent;
            }
            if (value < context.required.length) {
              context.required.room[value] = Level.Yield;
              context.parent.room[value] = parent;
            }
            break matched;
          }
          case ExprKindTag.Cond: {
            const test = kind.test;
            const branches2 = fileInBranches(file, kind.branches);
            const { yes, no } = branches2;
            if (test < context.required.length) {
              context.required.room[test] = Level.NullishCoalescing;
              context.parent.room[test] = parent;
            }
            if (yes < context.required.length) {
              context.required.room[yes] = Level.Yield;
              context.parent.room[yes] = parent;
            }
            if (no < context.required.length) {
              context.required.room[no] = Level.Yield;
              context.parent.room[no] = parent;
            }
            break matched;
          }
          case ExprKindTag.As: {
            const expr = kind.expr;
            if (expr < context.required.length) {
              context.required.room[expr] = Level.Compare;
              context.parent.room[expr] = parent;
            }
            break matched;
          }
          case ExprKindTag.Satisfies: {
            const expr = kind.expr;
            if (expr < context.required.length) {
              context.required.room[expr] = Level.Compare;
              context.parent.room[expr] = parent;
            }
            break matched;
          }
          case ExprKindTag.AsConst: {
            const expr = kind.value;
            if (expr < context.required.length) {
              context.required.room[expr] = Level.Compare;
              context.parent.room[expr] = parent;
            }
            break matched;
          }
          case ExprKindTag.NonNull: {
            const expr = kind.value;
            if (expr < context.required.length) {
              context.required.room[expr] = Level.Call;
              context.parent.room[expr] = parent;
            }
            break matched;
          }
          case ExprKindTag.Instantiation: {
            const expr = kind.expr;
            if (expr < context.required.length) {
              context.required.room[expr] = Level.Call;
              context.parent.room[expr] = parent;
            }
            break matched;
          }
          case ExprKindTag.Template: {
            const range = kind.exprs.range();
            const ids = file.ids;
            const [from, to] = range;
            for (let i = from; i < to; i++) {
              const inner = exprIdFrom(ids[i]);
              if (inner < context.required.length) {
                context.required.room[inner] = Level.Lowest;
                context.parent.room[inner] = parent;
              }
            }
            break matched;
          }
          default:
            break matched;
        }
        const child = file.calls[call].callee;
        if (child < context.required.length) {
          context.required.room[child] = Level.Call;
          context.parent.room[child] = parent;
        }
      }
      const exprKind = expr.kind;
      if (exprKind.kind === ExprKindTag.Binary || exprKind.kind === ExprKindTag.Cond) {
        const first =
          exprKind.kind === ExprKindTag.Binary ? exprKind.left : exprKind.kind === ExprKindTag.Cond ? exprKind.test : unreachable();
        if (first < context.isBeforeOperator.length) context.isBeforeOperator.room[first] = true;
      }
    }
    for (const statement of file.stmts) {
      const kind = statement.kind;
      switch (kind.kind) {
        case StmtKindTag.Expr: {
          const expr = kind.value;
          if (expr < context.required.length) context.required.room[expr] = Level.Lowest as Level;
          break;
        }
        case StmtKindTag.Return: {
          const expr = kind.value;
          if (expr < context.required.length) context.required.room[expr] = Level.Lowest as Level;
          break;
        }
        case StmtKindTag.Throw: {
          const expr = kind.value;
          if (expr < context.required.length) context.required.room[expr] = Level.Lowest as Level;
          break;
        }
        case StmtKindTag.If: {
          const test = kind.test;
          if (test < context.required.length) context.required.room[test] = Level.Lowest as Level;
          break;
        }
        case StmtKindTag.While: {
          const test = kind.test;
          if (test < context.required.length) context.required.room[test] = Level.Lowest as Level;
          break;
        }
        case StmtKindTag.DoWhile: {
          const test = kind.test;
          if (test < context.required.length) context.required.room[test] = Level.Lowest as Level;
          break;
        }
        case StmtKindTag.For: {
          const { test, update } = kind;
          if (test < context.required.length) context.required.room[test] = Level.Lowest as Level;
          if (update < context.required.length) context.required.room[update] = Level.Lowest as Level;
          break;
        }
        case StmtKindTag.ForIn: {
          const expr = kind.expr;
          if (expr < context.required.length) context.required.room[expr] = Level.Lowest as Level;
          break;
        }
        case StmtKindTag.Switch: {
          const expr = kind.expr;
          if (expr < context.required.length) context.required.room[expr] = Level.Lowest as Level;
          break;
        }
      }
    }
    for (const case_ of file.cases) {
      const expr = case_.test;
      if (expr < context.required.length) context.required.room[expr] = Level.Lowest as Level;
    }
    for (const classe of file.classes) {
      const at = classe.extends_;
      if (at < context.required.length) context.required.room[at] = Level.Call as Level;
    }
    return context;
  }

  startsAStatement(at: u32, isObject: boolean): boolean {
    for (;;) {
      const before = this.beforeTrivia(at);
      if (before === 0) return true;
      switch (this.byte((before - 1) >>> 0)) {
        case ch("("):
          at = (before - 1) >>> 0;
          break;
        case ch(";"):
        case ch("{"):
        case ch("}"):
          return true;
        case ch(">"):
          return isObject && before >= 2 && this.byte((before - 2) >>> 0) === ch("=");
        default:
          return endsWithText(cut(this.text, 0, before), "export default");
      }
    }
  }

  nextTokenExtendsType(end: u32): boolean {
    const next = this.afterTrivia(end);
    const byte = this.byte(next);
    const x = this.byte((next + 1) >>> 0);
    switch (byte) {
      case ch("|"):
        if (x === ch("|") || x === ch("=")) return false;
        return true;
      case ch("&"):
        if (x === ch("&") || x === ch("=")) return false;
        return true;
      case ch("?"):
        if (x === ch("?") || x === ch(".")) return false;
        return true;
      case ch("<"):
        if (x === ch("<") || x === ch("=")) return false;
        return true;
      case ch("["):
      case ch("."):
        return true;
      default:
        return false;
    }
  }

  needsParentheses(context: Context, operand: ExprId, slot: ExprId): boolean {
    if (levelLt(this.level(operand), context.required.room[slot])) return true;
    const kind = this.file.exprs[operand].kind;
    const exprId = exprIdSome(context.parent.room[slot]);
    if (exprId !== null) {
      const parent = this.file.exprs[exprId].kind;
      if (
        kind.kind === ExprKindTag.Binary &&
        (kind.op === BinOp.And || kind.op === BinOp.Or) &&
        parent.kind === ExprKindTag.Binary &&
        parent.op === BinOp.Nullish
      )
        return true;
      const exprKind = kind;
      if (
        exprKind.kind === ExprKindTag.Binary &&
        exprKind.op === BinOp.Nullish &&
        holdsFor(parent, exprKind => exprKind.kind === ExprKindTag.Binary && (exprKind.op === BinOp.And || exprKind.op === BinOp.Or))
      )
        return true;
    }
    const some2 = exprIdSome(context.parent.room[slot]);
    const parent = some2 !== null ? this.file.exprs[some2].kind : null;
    const chain =
      kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index
        ? kind.chain
        : kind.kind === ExprKindTag.Call
          ? this.file.calls[kind.value].chain
          : Chain.No;
    let holds: boolean = chain !== Chain.No && levelGte(context.required.room[slot], Level.Call);
    if (holds) {
      if (parent !== null) {
        const chain =
          parent.kind === ExprKindTag.Dot || parent.kind === ExprKindTag.Index
            ? parent.chain
            : parent.kind === ExprKindTag.Call
              ? this.file.calls[parent.value].chain
              : Chain.No;
        holds = chain === Chain.No;
      } else {
        holds = false;
      }
    }
    if (holds) return true;
    const isAmbiguousAtStatementStart =
      kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Class
        ? true
        : kind.kind === ExprKindTag.Fn
          ? this.file.fns[kind.value].kind !== FnKind.Arrow
          : false;
    return isAmbiguousAtStatementStart && this.startsAStatement(this.file.exprs[operand].pos, kind.kind === ExprKindTag.Object);
  }

  shape(expr: ExprId): [Shape, u32] {
    const node = this.file.exprs[expr];
    const kind = node.kind;
    let right: ExprId;
    switch (kind.kind) {
      case ExprKindTag.Dot:
        return [Shape.Dot, fileInNamePos(this.file, expr)];
      case ExprKindTag.Index: {
        const index = kind.index;
        return [Shape.Index, index < this.file.exprs.length ? this.file.exprs[index].pos : node.pos];
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        return [Shape.Call, this.file.calls[call].closePos];
      }
      case ExprKindTag.New:
        return [Shape.New, node.pos];
      case ExprKindTag.Unary:
        if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return [Shape.Postfix, node.pos];
        return [Shape.Prefix, node.pos];
      case ExprKindTag.Await:
      case ExprKindTag.Yield:
        return [Shape.Prefix, node.pos];
      case ExprKindTag.Binary:
        right = kind.right;
        break;
      case ExprKindTag.Assign:
        right = kind.value;
        break;
      case ExprKindTag.Cond: {
        const branches = kind.branches;
        const at = fileInBranches(this.file, branches).no;
        return [Shape.Conditional, at < this.file.exprs.length ? this.file.exprs[at].pos : node.pos];
      }
      default:
        return [Shape.Leaf, node.pos];
    }
    return [Shape.Binary, right < this.file.exprs.length ? this.file.exprs[right].pos : node.pos];
  }

  nameOfDottedIndex(expr: ExprId): u32 | null {
    const kind = this.file.exprs[expr].kind;
    if (kind.kind !== ExprKindTag.Index) return null;
    const index = kind.index;
    if (index >= this.file.exprs.length) return null;
    if (this.file.exprs[index].kind.kind === ExprKindTag.Dot) return fileInNamePos(this.file, index);
    return null;
  }

  isJavascriptWithout(erased: Lasting<[u32, u32][]>): boolean {
    const file = this.file;
    const all = file.stmts;
    const params = file.params;
    const importSpecs = file.importSpecs;
    const exportSpecs = file.exportSpecs;
    let found: boolean = true;
    outer: {
      for (const item of all) {
        const kind = item.kind;
        if (!(
          kind.kind === StmtKindTag.Enum ||
          kind.kind === StmtKindTag.Module ||
          kind.kind === StmtKindTag.ImportEquals ||
          kind.kind === StmtKindTag.ExportAssign
        ))
          continue;
        if (!isInside(erased, item.start)) {
          found = false;
          break outer;
        }
      }
      for (const param of params) {
        if ((param.flags & FLAGS_PARAMETER_PROPERTY) === 0) continue;
        if (!isInside(erased, param.pos)) {
          found = false;
          break outer;
        }
      }
      for (const importSpec of importSpecs) {
        const { typeOnly: item, start: item2 } = importSpec;
        if (!item) continue;
        if (!isInside(erased, item2)) {
          found = false;
          break outer;
        }
      }
      for (const exportSpec of exportSpecs) {
        const { typeOnly: item, start: item2 } = exportSpec;
        if (!item) continue;
        if (!isInside(erased, item2)) {
          found = false;
          break outer;
        }
      }
    }
    return found;
  }

  erasableRanges(): Pinned<Vec<[u32, u32]>> | null {
    const file = this.file;
    const all = this.slots().all();
    const ranges = pinned(new Vec<[u32, u32]>());
    for (const item of all) {
      if (item.end <= item.start) continue;
      ranges.push([item.start, item.end]);
    }
    for (const item of this.typeOnlyDeclarations().all()) ranges.push(this.withTrailingWhitespace(item[0], item[1]));
    const list = file.commentDirectives;
    const commentDirectives: Lasting<CommentDirective[]> = list !== null ? list.all() : [];
    for (const directive of commentDirectives) ranges.push(this.withTrailingWhitespace(directive.start, directive.end));
    const context = this.context();
    for (const chain of this.castChains().all()) {
      let inner: ExprId = chain.operand;
      for (const cast of chain.casts.all()) {
        const start = this.outerSpan(inner)[1];
        if (this.byte(file.exprs[cast].pos) === ch("<") && file.exprs[cast].pos < this.outerSpan(inner)[0]) return null;
        ranges.push([start, file.exprs[cast].end]);
        const parentheses = this.parentheses(cast);
        for (const [, open, close] of parentheses) {
          ranges.push([open, (open + 1) >>> 0]);
          ranges.push([(close - 1) >>> 0, close]);
        }
        inner = cast;
      }
      const parentheses = this.parentheses(chain.operand);
      if (parentheses.length !== 0) {
        if (parentheses.length === 1) {
          const open = parentheses[0][1];
          const close = parentheses[0][2];
          if (!this.needsParentheses(context, chain.operand, chain.outermost)) {
            ranges.push([open, (open + 1) >>> 0]);
            ranges.push([(close - 1) >>> 0, close]);
          }
        } else {
          return null;
        }
      }
    }
    for (const property of file.props) {
      if (!(property.kind === PropKind.Init && property.nameKind === NameKind.Identifier && property.key.kind === PropKeyKind.Name))
        continue;
      let operand: ExprId = property.value;
      for (;;) {
        const inner = fileInTypeAssertionOperand(file, operand);
        if (!(inner !== null && this.parentheses(operand).length === 0)) break;
        operand = inner;
      }
      if (!(operand < file.exprs.length && operand !== property.value && this.parentheses(operand).length === 0)) continue;
      const node = file.exprs[operand];
      if (node.kind.kind === ExprKindTag.Ident && isSame(this.word(node.pos), this.word(property.pos)))
        ranges.push([property.pos, node.pos]);
    }
    sharedSortByKey(ranges.all(), (range: [u32, u32]): [u32, u32] => [range[0], range[1]], u32AndReverseU32CmpOrd2);
    const outermost = pinned(new Vec<[u32, u32]>());
    for (const range of ranges.all()) {
      if (outermost.length > 0) {
        const last = outermost.room[outermost.length - 1];
        if (range[1] <= last[1]) continue;
      }
      if (outermost.length > 0) {
        const last = outermost.room[outermost.length - 1];
        if (range[0] < last[1]) return null;
      }
      outermost.push(range);
    }
    return outermost;
  }

  word(at: u32): Bytes {
    return cut(this.text, at, this.tokenEnd(at));
  }

  hasDefaultExport(): boolean {
    let holds = this.file.exportSpecs.some(x => {
      return isText(this.word(x.pos), "default");
    });
    if (!holds) {
      holds = this.file.stmts.some(x => {
        return x.kind.kind === StmtKindTag.ExportDefault;
      });
    }
    return holds || this.file.modifiersOfStmts.some(x => (fileInModifiersToFlags(this.file, x[1]) & FLAGS_DEFAULT) >>> 0 === FLAGS_DEFAULT);
  }

  identifiers(pattern: PatId, found: Pinned<Vec<u32>>): void {
    if (pattern >= this.file.pats.length) return;
    const node = this.file.pats[pattern];
    const kind = node.kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return;
      case PatKindTag.Ident:
        found.push(node.pos);
        return;
      case PatKindTag.Object: {
        const properties = kind.value;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        for (let i = from; i < end; i++) {
          const property = patPropIdFrom(i);
          this.identifiers(this.file.patProps[property].value, found);
        }
        return;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        for (let i = from; i < end; i++) {
          const element = patElemIdFrom(i);
          this.identifiers(this.file.patElems[element].pat, found);
        }
        return;
      }
    }
  }

  namespaceObjects(): Records<NamespaceObject> {
    const file = this.file;
    const all = file.varDecls;
    const map = pinned(HashMap.default2<Bytes, VarDecl, typeof OfBytes4>(OfBytes4));
    for (const item of all) {
      const kind = file.pats[item.pat].kind;
      const holds =
        kind.kind === PatKindTag.Ident &&
        item.init < file.exprs.length &&
        holdsFor(file.exprs[item.init], init => holdsFor(init.kind, kind => kind.kind === ExprKindTag.Object && kind.value.isEmpty()));
      if (!holds) continue;
      const k = this.word(file.pats[item.pat].pos);
      map.insert(k, item);
    }
    const found = pinned(new Records<NamespaceObject>());
    for (const expr of file.exprs) {
      const kind = expr.kind;
      if (kind.kind !== ExprKindTag.Call) continue;
      const call = kind.value;
      const range = file.calls[call].args.range();
      const ids = file.ids;
      const [from, to] = range;
      const arguments_ = pinned(new Vec<Expr>());
      arguments_.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) arguments_.push(file.exprs[exprIdFrom(ids[i])]);
      if (arguments_.length !== 2) continue;
      const callee = file.exprs[file.calls[call].callee];
      const object = arguments_.room[0];
      const getters = arguments_.room[1];
      const calleeKind = callee.kind;
      const objectKind = object.kind;
      const gettersKind = getters.kind;
      if (!(calleeKind.kind === ExprKindTag.Ident && objectKind.kind === ExprKindTag.Ident && gettersKind.kind === ExprKindTag.Object))
        continue;
      const gettersKindGetters = gettersKind.value;
      const k = this.word(object.pos);
      const mapIsSame = map.find(k);
      const variable = mapIsSame !== null ? (isText(this.word(callee.pos), "__export") ? map.rows.values.room[mapIsSame] : null) : null;
      if (variable === null) continue;
      const fromStart = gettersKindGetters.start;
      const end = (gettersKindGetters.start + gettersKindGetters.len) >>> 0;
      const members = pinned(new Vec<[Bytes, Bytes]>());
      let holds: boolean = true;
      for (let i = fromStart; i < end; i++) {
        const f = (getter: Prop): [Bytes, Bytes] | null => {
          const at = getter.value;
          if (at >= file.exprs.length) return null;
          const kind = file.exprs[at].kind;
          if (kind.kind !== ExprKindTag.Fn) return null;
          const function_ = kind.value;
          const fileBody = file.fns[function_].body;
          if (fileBody.kind !== FnBodyKind.Expr) return null;
          const body = fileBody.value;
          return file.exprs[body].kind.kind === ExprKindTag.Ident ? [this.word(getter.pos), this.word(file.exprs[body].pos)] : null;
        };
        const f2 = f(file.props[propIdFrom(i)]);
        if (f2 !== null) members.push(f2);
        if (f2 === null) {
          holds = false;
          break;
        }
      }
      if (holds) found.push(new NamespaceObject(this.word(object.pos), variable, members.moved()));
    }
    return found.moved();
  }

  ambientVariable(binding: u32, local: Bytes, types: Pinned<ModuleTypes> | null): Pinned<Vec<Piece>> | null {
    const file = this.file;
    const declaration =
      file.varDecls.find(item => file.pats[item.pat].pos === binding && file.pats[item.pat].kind.kind === PatKindTag.Ident) ?? null;
    if (declaration === null) return null;
    const kind = declaration.kind;
    let keyword: Bytes;
    switch (kind) {
      case VarKind.Var:
        keyword = letters("var ");
        break;
      case VarKind.Let:
        keyword = letters("let ");
        break;
      case VarKind.Const:
        keyword = letters("const ");
        break;
      default:
        return null;
    }
    const head: Piece = { kind: PieceKind.Text, value: pinned(concat(letters("declare "), keyword, local, letters(": "))) };
    const annotation2 = typeNodeIdSome(declaration.ty);
    let annotation: Pinned<Vec<Piece>>;
    if (annotation2 !== null) {
      const [start, end]: [u32, u32] = this.typeSpan(annotation2);
      annotation = vecOf([{ kind: PieceKind.Source, first: start, second: end }]);
    } else {
      if (types === null) return null;
      const constantType = types.constantType(binding);
      if (constantType === null) return null;
      annotation = vecOf([{ kind: PieceKind.Text, value: pinned(Buf.of(constantType)) }]);
    }
    const pieces = annotation.all();
    const pieces2: Lasting<Piece[]> = [{ kind: PieceKind.Text, value: Buf.ofText(";\n") }];
    const vec = pinned(new Vec<Piece>());
    for (const item of [head] as const) vec.push(item);
    vec.add(pieces);
    vec.add(pieces2);
    return vec;
  }

  ambientFunction(binding: u32, local: Bytes): Pinned<Vec<Piece>> | null {
    const file = this.file;
    const function_ =
      file.fns.find(item => item.kind === FnKind.Decl && item.namePos === binding && item.body.kind !== FnBodyKind.None) ?? null;
    if (function_ === null) return null;
    const typeNodeId = typeNodeIdSome(function_.ret);
    if (typeNodeId === null) return null;
    const end = this.typeSpan(typeNodeId)[1];
    const from = function_.params.start;
    const end2 = (function_.params.start + function_.params.len) >>> 0;
    let holds: boolean = true;
    for (let i = from; i < end2; i++) {
      const parameter = paramIdFrom(i);
      const fileParameter = file.params[parameter];
      if (!(
        typeNodeIdIsSome(fileParameter.ty) &&
        exprIdIsNone(fileParameter.default_) &&
        file.pats[fileParameter.pat].kind.kind === PatKindTag.Ident
      )) {
        holds = false;
        break;
      }
    }
    return holds
      ? vecOf([
          { kind: PieceKind.Text, value: pinned(concat(letters("declare function "), local)) },
          { kind: PieceKind.Source, first: this.tokenEnd(binding), second: end },
          { kind: PieceKind.Text, value: Buf.ofText(";\n") },
        ])
      : null;
  }

  overloadSignatures(found: Pinned<Declared>): Vec<StmtId> {
    const file = this.file;
    const all = found.statements.all();
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      const kind = file.stmts[item].kind;
      const x = kind.kind === StmtKindTag.Fn && file.fns[kind.value].body.kind === FnBodyKind.None;
      if (!(x && (fileInModifiersToFlags(file, fileInStmtModifiers(file, item)) & FLAGS_AMBIENT) >>> 0 !== FLAGS_AMBIENT)) continue;
      vec.push(item);
    }
    return vec.moved();
  }

  exportedNames(): HashSet<Bytes, typeof OfBytes4> {
    const all = this.file.exportSpecs;
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const item of all) {
      const value = this.word(item.pos);
      set.insert(value);
    }
    return set.moved();
  }

  topLevelValueNames(): Vec<u32> {
    const file = this.file;
    const names = pinned(new Vec<u32>());
    const range = file.body.range();
    const all = file.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const id = stmtIdFrom(all[i]);
      const kind = file.stmts[id].kind;
      switch (kind.kind) {
        case StmtKindTag.Var: {
          const declarations = kind.value;
          const fromStart = declarations.start;
          const end = (declarations.start + declarations.len) >>> 0;
          for (let i2 = fromStart; i2 < end; i2++) {
            const declaration = varDeclIdFrom(i2);
            this.identifiers(file.varDecls[declaration].pat, names);
          }
          break;
        }
        case StmtKindTag.Fn: {
          const function_ = kind.value;
          names.push(file.fns[function_].namePos);
          break;
        }
        case StmtKindTag.Class: {
          const class_ = kind.value;
          names.push(file.classes[class_].namePos);
          break;
        }
      }
    }
    return names.moved();
  }

  nestedNames(): HashSet<Bytes, typeof OfBytes4> {
    const file = this.file;
    const range = file.body.range();
    const all = file.ids;
    const [from, to] = range;
    const set = pinned(HashSet.default2<StmtId, typeof OfStmtId>(OfStmtId));
    for (let i = from; i < to; i++) {
      const value = stmtIdFrom(all[i]);
      set.insert(value);
    }
    const topLevelValueNames = this.topLevelValueNames().all();
    const set2 = pinned(HashSet.default2<u32, typeof OfU32>(OfU32));
    for (const value of topLevelValueNames) set2.insert(value);
    const file2 = this.file;
    const pats = file2.pats;
    const fns = file2.fns;
    const typeParams = file.typeParams;
    const interfaces = file.interfaces;
    const aliases = file.aliases;
    const list = file.enums;
    const enums: Lasting<Enum[]> = list !== null ? list.all() : [];
    const modules = file.modules;
    const modules2: Lasting<Module[]> = modules !== null ? modules.all() : [];
    const set3 = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    const vec = pinned(new Vec<u32>());
    for (const pat of pats) {
      if (pat.kind.kind !== PatKindTag.Ident) continue;
      if (set2.has(pat.pos)) continue;
      vec.push(pat.pos);
    }
    for (const fn of fns) {
      if (!atomIsSome(fn.name)) continue;
      const kind = fn.kind;
      if (!(kind === FnKind.Decl || kind === FnKind.Expr)) continue;
      if (set2.has(fn.namePos)) continue;
      vec.push(fn.namePos);
    }
    for (const classe of file2.classes) {
      if (!atomIsSome(classe.name)) continue;
      if (set2.has(classe.namePos)) continue;
      vec.push(classe.namePos);
    }
    for (const typeParam of typeParams) vec.push(typeParam.pos);
    for (const interface2 of interfaces) {
      if (set.has(interface2.stmt)) continue;
      vec.push(interface2.namePos);
    }
    for (const aliase of aliases) {
      if (set.has(aliase.stmt)) continue;
      vec.push(aliase.namePos);
    }
    for (const enum2 of enums) {
      if (set.has(enum2.stmt)) continue;
      vec.push(enum2.namePos);
    }
    for (const item of modules2) {
      if (!(!set.has(item.stmt) && item.name.kind === ModuleNameKind.Ident)) continue;
      vec.push(item.namePos);
    }
    for (const value of vec.all()) {
      const word = this.word(value);
      set3.insert(word);
    }
    return set3.moved();
  }

  topLevelDeclarations(): HashMap<Bytes, Pinned<Declared>, typeof OfBytes4, Records<Declared>> {
    const file = this.file;
    const declared = pinned(HashMap.default2_2<Bytes, Pinned<Declared>, typeof OfBytes4>(OfBytes4));
    const range = file.body.range();
    const all = file.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const id = stmtIdFrom(all[i]);
      const statement = file.stmts[id];
      const isTypeOnly = this.isTypeOnlyStatement(id);
      const names = pinned(new Vec<u32>());
      const kind = statement.kind;
      switch (kind.kind) {
        case StmtKindTag.Fn: {
          const function_ = kind.value;
          names.push(file.fns[function_].namePos);
          break;
        }
        case StmtKindTag.Class: {
          const class_ = kind.value;
          names.push(file.classes[class_].namePos);
          break;
        }
        case StmtKindTag.Interface: {
          const interface_ = kind.value;
          names.push(file.interfaces[interface_].namePos);
          break;
        }
        case StmtKindTag.TypeAlias: {
          const alias = kind.value;
          names.push(file.aliases[alias].namePos);
          break;
        }
        case StmtKindTag.Enum: {
          const enumStatement = kind.value;
          const list = file.enums;
          names.push((list !== null ? list.all() : [])[enumStatement].namePos);
          break;
        }
        case StmtKindTag.Module: {
          const module = kind.value;
          const list = file.modules;
          const moduleName = (list !== null ? list.all() : [])[module].name;
          if (moduleName.kind === ModuleNameKind.Ident) {
            const list = file.modules;
            names.push((list !== null ? list.all() : [])[module].namePos);
            break;
          }
          break;
        }
        case StmtKindTag.Var: {
          const declarations = kind.value;
          const fromStart = declarations.start;
          const end = (declarations.start + declarations.len) >>> 0;
          for (let i2 = fromStart; i2 < end; i2++) {
            const declaration = varDeclIdFrom(i2);
            this.identifiers(file.varDecls[declaration].pat, names);
          }
          break;
        }
        case StmtKindTag.Import: {
          const import_ = kind.value;
          const fileImport = file.imports[import_];
          const default_: [u32, ImportedAs] | null = atomIsSome(fileImport.default_)
            ? [fileImport.defaultPos, { kind: ImportedAsKind.Default }]
            : null;
          const namespace: [u32, ImportedAs] | null = atomIsSome(fileImport.namespace)
            ? [fileImport.namespacePos, { kind: ImportedAsKind.Namespace }]
            : null;
          const fromStart = fileImport.named.start;
          const end = (fileImport.named.start + fileImport.named.len) >>> 0;
          const importedAss: Lasting<[u32, ImportedAs][]> = default_ !== null ? [default_] : [];
          const importedAss2: Lasting<[u32, ImportedAs][]> = namespace !== null ? [namespace] : [];
          for (const [at, importedAs] of importedAss) {
            const entry2 = declared.getOrInsertWith(this.word(at), () => Declared.default());
            entry2.bindings.push(at);
            entry2.import_ = [id, importedAs];
          }
          for (const [at, importedAs] of importedAss2) {
            const entry2 = declared.getOrInsertWith(this.word(at), () => Declared.default());
            entry2.bindings.push(at);
            entry2.import_ = [id, importedAs];
          }
          for (let i2 = fromStart; i2 < end; i2++) {
            const specifier = importSpecIdFrom(i2);
            const importedAs: ImportedAs = { kind: ImportedAsKind.Named, value: specifier };
            const at = file.importSpecs[specifier].pos;
            const entry2 = declared.getOrInsertWith(this.word(at), () => Declared.default());
            entry2.bindings.push(at);
            entry2.import_ = [id, importedAs];
          }
          break;
        }
        case StmtKindTag.ExportDefault: {
          const value = fileInSkipTypeAssertions(file, kind.value);
          const entry2 = declared.getOrInsertWith(letters("default"), () => Declared.default());
          if (value < file.exprs.length) entry2.bindings.push(file.exprs[value].pos);
          entry2.isDefaultExpression = true;
          break;
        }
      }
      for (const at of names.all()) {
        if (!(at > 0 || statement.start === 0)) continue;
        const entry2 = declared.getOrInsertWith(this.word(at), () => Declared.default());
        entry2.names.push(at);
        if (isTypeOnly) entry2.statements.push(id);
        else entry2.bindings.push(at);
        const holds =
          isTypeOnly &&
          holdsFor(
            statement.kind,
            kind =>
              kind.kind === StmtKindTag.Var ||
              kind.kind === StmtKindTag.Class ||
              kind.kind === StmtKindTag.Enum ||
              kind.kind === StmtKindTag.Fn,
          );
        entry2.isAmbientValue ||= holds;
        const kind = statement.kind;
        switch (kind.kind) {
          case StmtKindTag.Enum:
            if (!isTypeOnly) {
              entry2.enumStatement = id as u32 | null;
              break;
            }
            break;
          case StmtKindTag.Class: {
            const class_ = kind.value;
            entry2.typeParameters = file.classes[class_].typeParams.len;
            break;
          }
          case StmtKindTag.Fn: {
            const function_ = kind.value;
            entry2.isFunction = true;
            entry2.typeParameters = file.fns[function_].typeParams.len;
            break;
          }
        }
      }
    }
    return declared.moved();
  }
}

function isBlank(bytes: Bytes): boolean {
  "use inline";
  return bytes.every(x => x === 32 || x === 9);
}

function lineStart(text: Bytes, at: usize): usize {
  "use inline";
  const lastIndex = immutableLastIndexOfChar(cut(text, 0, at), 10);
  return lastIndex !== null ? lastIndex + 1 : 0;
}

function isInside(sortedRanges: Lasting<[u32, u32][]>, at: u32): boolean {
  "use inline";
  const until = partitionPoint(sortedRanges, 0, sortedRanges.length, range => range[0] <= at);
  return until > 0 && at < sortedRanges[until - 1][1];
}

function isCovered(sortedRanges: Lasting<[u32, u32][]>, start: u32, end: u32): boolean {
  "use inline";
  const until = partitionPoint(sortedRanges, 0, sortedRanges.length, range => range[0] <= start);
  return until > 0 && end <= sortedRanges[until - 1][1];
}

function typedFilesMerged(ranges: Pinned<Vec<[u32, u32]>>): Vec<[u32, u32]> {
  sortPart(ranges.room, 0, ranges.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  const merged = pinned(new Vec<[u32, u32]>());
  for (const range of ranges.all()) {
    const last = merged.length - 1;
    if (merged.length > 0 && range[0] < merged.room[last][1]) {
      merged.room[last] = [merged.room[last][0], Math.max(merged.room[last][1], range[1])];
    } else {
      merged.push(range);
    }
  }
  return merged.moved();
}

function isTypescript(path: Bytes): boolean {
  return IS_TYPESCRIPT_PATH_TABLE.some(x => endsWith(path, x));
}

function parse(session: Pinned<Session>, atoms: Pinned<Interner>, path: Bytes, text: Bytes): Pinned<FileInInArena> {
  "use inline";
  const kind = endsWithText(path, ".tsx") ? ScriptKind.Tsx : ScriptKind.Ts;
  return parseAs(kind, session, atoms, path, text);
}

function parseAs(kind: ScriptKind, session: Pinned<Session>, atoms: Pinned<Interner>, path: Bytes, text: Bytes): Pinned<FileInInArena> {
  const dialect = Dialect.default();
  const file = summarizeAs(dialect, path, kind, text, atoms, false, true);
  if (file.hasErrors || file.hasParseDiagnostics || file.ranOutOfStack) {
    const all = cowDeref<SemaHirDiagnostic, Records<SemaHirDiagnostic>>(file.diagnostics);
    throw new ThrownTypedFilesError({
      kind: TypedFilesErrorKind.NotTypeScript,
      path: pinned(Buf.of(path)),
      offset: all.length > 0 ? all[0].start : file.errorPos,
    });
  }
  return file;
}

function eraseTypes(path: Bytes, typescript: Bytes): Pinned<Buf> | null {
  const session = pinned(Session.new());
  try {
    const atoms = Interner.newIn(session);
    const file: Pinned<FileInInArena> | null = orNull(() => parse(session, atoms, path, typescript), ThrownTypedFilesError);
    if (file === null) return null;
    const syntax = new Syntax(file, typescript);
    const ranges: Pinned<Vec<[u32, u32]>> | null = syntax.erasableRanges();
    if (ranges === null) return null;
    if (!syntax.isJavascriptWithout(ranges.all())) return null;
    const javascript = pinned(new Buf(typescript.length));
    let at: usize = 0;
    const all = ranges.all();
    for (const [start, end] of all) {
      javascript.add(cut(typescript, at, start));
      at = end;
    }
    javascript.add(cut(typescript, at));
    return javascript;
  } finally {
    session.drop();
  }
}

class Mappings implements Value {
  constructor(readonly entries: Inline<Pinned<Vec<[u32, u32, u32]>>>) {}

  static decode(mappings: Bytes, javascript: Bytes, sources: Lasting<Source[]>): Mappings {
    const generatedLines = pinned(computeEcmaLineStarts(javascript));
    const sourceLines = mappedList<Source, Pinned<Vec<u32>>>(sources, item => computeEcmaLineStarts(item.text));
    const entries = pinned(new Vec<[u32, u32, u32]>());
    let source: i64 = 0n;
    let line: i64 = 0n;
    let column: i64 = 0n;
    const iterator = split(mappings, letters(";"));
    let count = 0;
    for (let segments = iterator.iteratorNext(); segments !== null; segments = iterator.iteratorNext()) {
      const i = count++;
      if (i >= generatedLines.length) break;
      const lineOffset = generatedLines.room[i];
      let generatedColumn: i64 = 0n;
      let generatedOffset: usize = lineOffset;
      let walked: i64 = 0n;
      const iterator2 = split(segments, letters(","));
      for (let segment = iterator2.iteratorNext(); segment !== null; segment = iterator2.iteratorNext()) {
        if (segment.length === 0) continue;
        let fields: [i64, i64, i64, i64, i64] = [0n, 0n, 0n, 0n, 0n];
        let count: usize = 0;
        let value: i64 = 0n;
        let shift: i32 = 0;
        for (const byte of segment) {
          let x: u8;
          switch (byte) {
            case ch("A"):
            case ch("B"):
            case ch("C"):
            case ch("D"):
            case ch("E"):
            case ch("F"):
            case ch("G"):
            case ch("H"):
            case ch("I"):
            case ch("J"):
            case ch("K"):
            case ch("L"):
            case ch("M"):
            case ch("N"):
            case ch("O"):
            case ch("P"):
            case ch("Q"):
            case ch("R"):
            case ch("S"):
            case ch("T"):
            case ch("U"):
            case ch("V"):
            case ch("W"):
            case ch("X"):
            case ch("Y"):
            case ch("Z"):
              x = (byte - ch("A")) & 255;
              break;
            case ch("a"):
            case ch("b"):
            case ch("c"):
            case ch("d"):
            case ch("e"):
            case ch("f"):
            case ch("g"):
            case ch("h"):
            case ch("i"):
            case ch("j"):
            case ch("k"):
            case ch("l"):
            case ch("m"):
            case ch("n"):
            case ch("o"):
            case ch("p"):
            case ch("q"):
            case ch("r"):
            case ch("s"):
            case ch("t"):
            case ch("u"):
            case ch("v"):
            case ch("w"):
            case ch("x"):
            case ch("y"):
            case ch("z"):
              x = (((byte - ch("a")) & 255) + 26) & 255;
              break;
            case ch("0"):
            case ch("1"):
            case ch("2"):
            case ch("3"):
            case ch("4"):
            case ch("5"):
            case ch("6"):
            case ch("7"):
            case ch("8"):
            case ch("9"):
              x = (((byte - ch("0")) & 255) + 52) & 255;
              break;
            case ch("+"):
              x = 62;
              break;
            case ch("/"):
              x = 63;
              break;
            default:
              throw new ThrownTypedFilesError({ kind: TypedFilesErrorKind.MappingsNotBase64 });
          }
          const digit = i64(x);
          value |= wrapI64((digit & 31n) << i64(shift));
          shift = (shift + 5) | 0;
          if ((digit & 32n) === 0n) {
            if (count < 5) fields = with5(fields, count, (value & 1n) === 1n ? -(value >> 1n) : value >> 1n);
            count += 1;
            value = 0n;
            shift = 0;
          }
        }
        generatedColumn = wrapI64(generatedColumn + fields[0]);
        if (count < 4) continue;
        source = wrapI64(source + fields[1]);
        line = wrapI64(line + fields[2]);
        column = wrapI64(column + fields[3]);
        generatedOffset = offsetInLine(javascript, generatedOffset, usizeOf(wrapU64(maxI64(wrapI64(generatedColumn - walked), 0n))));
        walked = generatedColumn;
        const at = usizeOf(wrapU64(source));
        if (at >= sourceLines.length) continue;
        const lines = sourceLines.room[at];
        const at2 = usizeOf(wrapU64(line));
        if (at2 >= lines.length) continue;
        const start = lines.room[at2];
        const original = offsetInLine(sources[usizeOf(wrapU64(source))].text, start, usizeOf(wrapU64(maxI64(column, 0n))));
        entries.push([generatedOffset >>> 0, int(source & 0xffffffffn), original >>> 0]);
      }
    }
    sharedSortByKey(entries.all(), entry => entry[0], u32Cmp);
    return new Mappings(entries.moved());
  }

  moveBehind(this: Pinned<Mappings>, sortedOffsets: Lasting<u32[]>): void {
    const all = this.entries.all();
    for (let i = 0; i < all.length; i++) {
      all[i] = [
        (all[i][0] + (partitionPoint(sortedOffsets, 0, sortedOffsets.length, given => given <= all[i][0]) >>> 0)) >>> 0,
        all[i][1],
        all[i][2],
      ];
    }
  }

  original(this: Pinned<Mappings>, generated: u32): [u32, u32] | null {
    const until = partitionPoint(this.entries.room, 0, this.entries.length, entry => entry[0] <= generated);
    if (!(until > 0 && this.entries.room[until - 1][0] === generated)) return null;
    const last = this.entries.room[until - 1];
    return [last[1], last[2]];
  }
}

function offsetInLine(text: Bytes, from: usize, columns: usize): usize {
  let at: usize = from;
  let left: usize = columns;
  while (left > 0 && at < text.length) {
    const c = text[at];
    let bytes: usize;
    let units: usize;
    matched: {
      if (c <= 127) {
        bytes = 1;
        units = 1;
        break matched;
      }
      if (c >= 128 && c <= 223) {
        bytes = 2;
        units = 1;
        break matched;
      }
      switch (c) {
        case 224:
        case 225:
        case 226:
        case 227:
        case 228:
        case 229:
        case 230:
        case 231:
        case 232:
        case 233:
        case 234:
        case 235:
        case 236:
        case 237:
        case 238:
        case 239:
          bytes = 3;
          units = 1;
          break matched;
      }
      bytes = 4;
      units = 2;
    }
    at += bytes;
    left = Math.max(left - units, 0);
  }
  return Math.min(at, text.length);
}

export function orderCmp_1359(self: Order, other: Order): int {
  "use inline";
  if (self.kind === OrderKind.Open && other.kind === OrderKind.Open) {
    const self0 = self.value;
    const arg10 = other.value;
    return orderOf(self0, arg10);
  }
  if (self.kind === OrderKind.Close && other.kind === OrderKind.Close) {
    const self0 = self.value;
    const arg10 = other.value;
    return orderOf(self0, arg10);
  }
  return orderOf(self.kind, other.kind);
}

export const enum OrderKind {
  Line,
  Signature,
  Directive,
  MemberStart,
  MemberName,
  Open,
  Close,
  Slot,
}
export type Order =
  | { readonly kind: OrderKind.Line }
  | { readonly kind: OrderKind.Signature }
  | { readonly kind: OrderKind.Directive }
  | { readonly kind: OrderKind.MemberStart }
  | { readonly kind: OrderKind.MemberName }
  | { readonly kind: OrderKind.Open; readonly value: u32 }
  | { readonly kind: OrderKind.Close; readonly value: u32 }
  | { readonly kind: OrderKind.Slot };

class Insertions implements Value {
  constructor(readonly list: Inline<Pinned<Vec<[u32, Order, usize, Pinned<Buf>]>>>) {}

  moved(): Insertions {
    return new Insertions(this.list.moved());
  }

  add(this: Pinned<Insertions>, at: u32, order: Order, text: Pinned<Buf>): void {
    "use inline";
    if (text.length !== 0) this.list.push([at, order, this.list.length, text]);
  }

  addLineBefore(this: Pinned<Insertions>, javascript: Bytes, at: u32, text: Bytes): void {
    this.addLineInOrder(javascript, at, { kind: OrderKind.Line }, text);
  }

  addLineInOrder(this: Pinned<Insertions>, javascript: Bytes, at: u32, order: Order, text: Bytes): void {
    const indent = cut(javascript, lineStart(javascript, at), at);
    this.add(at, order, concat(text, letters("\n"), isBlank(indent) ? indent : NOTHING));
  }

  ignoreAfterLineBreaks(this: Pinned<Insertions>, start: u32, end: u32): void {
    const all = this.list.all();
    for (let i = 0; i < all.length; i++) {
      if (!(start < all[i][0] && all[i][0] <= end)) continue;
      const text = all[i][3];
      const last = immutableLastIndexOfChar(text.bytes(), 10);
      if (last !== null) {
        const all = "\n// @ts-ignore";
        const buf = pinned(new Buf());
        buf.reserve(14);
        for (let i2 = 0; i2 < 14; i2++) buf.push(all.charCodeAt(i2));
        text.splice(last, last, buf);
      }
    }
  }

  withApply(this: Pinned<Insertions>, javascript: Bytes): Buf {
    sharedSortByKey(
      this.list.all(),
      (a: [u32, Order, usize, Pinned<Buf>]): [u32, Order, usize] => [a[0], a[1], a[2]],
      u32AndTypedFilesOrderAndUsizeCmpOrd2,
    );
    const text = pinned(new Buf(javascript.length * 2));
    const append = (text: Pinned<Buf>, bytes: Bytes): void => {
      if (text.length > 0 && bytes.length > 0) {
        const last = text.room[text.length - 1];
        const first = bytes[0];
        if (
          ((isAsciiAlphanumeric(last) || last === 95 || last === 36 || last >= 128) &&
            (isAsciiAlphanumeric(first) || first === 95 || first === 36 || first >= 128)) ||
          (last === ch("!") && first === ch("="))
        )
          text.push(ch(" "));
      }
      text.add(bytes);
    };
    let at: usize = 0;
    const all = this.list.all();
    for (const [offset, , , inserted] of all) {
      append(text, cut(javascript, at, offset));
      append(text, inserted.bytes());
      at = offset;
    }
    append(text, cut(javascript, at));
    return text.moved();
  }
}

function outermostOnly(slots: Pinned<Vec<Slot>>, regions: Lasting<[u32, u32][]>): Vec<Slot> {
  slots.retain(slot => slot.end > slot.start);
  sharedSortByKey(slots.all(), (slot: Slot): [u32, u32] => [slot.start, slot.end], u32AndReverseU32CmpOrd2);
  const retained = pinned(new Vec<Slot>());
  let covered: u32 = 0;
  for (const slot of slots.all()) {
    const isInRegion = regions.some(x => x[0] <= slot.start && slot.end <= x[1]);
    if (slot.start >= covered && !isInRegion) {
      covered = slot.end;
      retained.push(slot);
    }
  }
  return retained.moved();
}

class TypedText implements Value {
  constructor(
    readonly text: Inline<Pinned<Buf>>,
    readonly droppedCasts: usize,
    readonly hasDefaultExport: boolean,
    readonly modulesOfUntypedValues: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly source: Pinned<Buf> | null,
  ) {}
}

class Bundle implements Value {
  constructor(
    readonly modules: Lasting<ModuleTypes[]>,
    readonly emittedDeclarations: Lasting<ModuleTypes[]>,
    readonly entryPoint: Bytes | null,
  ) {}
}

class Written implements Value {
  constructor(
    readonly syntax: Syntax,
    readonly types: Pinned<ModuleTypes> | null,
    readonly typeRanges: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly declarations: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly edits: Inline<Pinned<Vec<[u32, u32, Pinned<Buf>]>>>,
  ) {}

  isUnchecked(this: Pinned<Written>): boolean {
    return this.syntax.file.checkDirective === false;
  }

  text(this: Pinned<Written>, start: u32, end: u32): Buf {
    const text = pinned(new Buf());
    let at: u32 = start;
    const from = partitionPoint(this.edits.room, 0, this.edits.length, edit => edit[0] < start);
    for (let i = from; i < this.edits.length; i++) {
      const edit = this.edits.room[i];
      if (edit[1] > end) break;
      const [editStart, editEnd, replacement] = edit;
      text.add(cut(this.syntax.text, at, editStart));
      text.add(replacement.bytes());
      at = editEnd;
    }
    text.add(cut(this.syntax.text, at, end));
    return text.moved();
  }

  trimmedText(this: Pinned<Written>, start: u32, end: u32): Buf {
    "use inline";
    const buffer = pinned(this.text(start, end));
    return Buf.of(trimAscii(buffer.bytes()));
  }

  typesOfNamespace(this: Pinned<Written>, id: StmtId, droppedModifiers: Flags): Pinned<Buf> | null {
    const syntax = this.syntax;
    const file = this.syntax.file;
    const kind = file.stmts[id].kind;
    if (kind.kind !== StmtKindTag.Module) return null;
    const declared = kind.value;
    const list = file.modules;
    const pair = (list !== null ? list.all() : [])[declared].body.range();
    const all = file.ids;
    const [from, to] = pair;
    const inside = pinned(new Vec<Pinned<Buf>>());
    for (let i = from; i < to; i++) {
      const inner = stmtIdFrom(all[i]);
      const buf: Pinned<Buf> | null = syntax.isTypeOnlyStatement(inner) ? this.statementText(inner, 0) : this.typesOfNamespace(inner, 0);
      if (buf === null) continue;
      inside.push(buf);
    }
    if (inside.length === 0) return null;
    const isExported =
      (fileInModifiersToFlags(file, fileInStmtModifiers(file, id)) & FLAGS_EXPORT) >>> 0 === FLAGS_EXPORT &&
      (droppedModifiers & FLAGS_EXPORT) === 0;
    const modules = file.modules;
    const x = (modules !== null ? modules.all() : [])[declared].namePos;
    const fileList = file.modules;
    const name: Pinned<Buf> = this.trimmedText(x, syntax.tokenEnd((fileList !== null ? fileList.all() : [])[declared].namePos));
    const bytes: Bytes = isExported ? letters("export namespace ") : letters("namespace ");
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const item of inside.all()) {
      if (!isFirst) buf.push(ch("\n"));
      isFirst = false;
      buf.add(item.bytes());
    }
    return concat(bytes, name.bytes(), letters(" {\n"), buf.bytes(), letters("\n}"));
  }

  mergedAugmentationText(this: Pinned<Written>, statement: Stmt): Pinned<Buf> | null {
    const file = this.syntax.file;
    const kind = statement.kind;
    if (kind.kind !== StmtKindTag.Module) return null;
    const declared = kind.value;
    const types = this.types;
    if (types === null) return null;
    if ((types.augmentedModules.all().find(item => item[0] === statement.start) ?? null) === null) return null;
    const list = file.modules;
    const pair = (list !== null ? list.all() : [])[declared].body.range();
    const ids = file.ids;
    const [from, to] = pair;
    const vec = pinned(new Vec<Pinned<Buf>>());
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) {
      const inner = stmtIdFrom(ids[i]);
      const kind = file.stmts[inner].kind;
      const declare = kind.kind === StmtKindTag.Interface || kind.kind === StmtKindTag.TypeAlias ? NOTHING : letters("declare ");
      const buffer = pinned(this.statementText(inner, FLAGS_EXPORT | FLAGS_DEFAULT | FLAGS_AMBIENT));
      vec.push(concat(declare, buffer.bytes()));
    }
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const item of vec.all()) {
      if (!isFirst) buf.push(ch("\n"));
      isFirst = false;
      buf.add(item.bytes());
    }
    return buf;
  }

  statementText(this: Pinned<Written>, id: StmtId, droppedModifiers: Flags): Buf {
    const statement = this.syntax.file.stmts[id];
    const text = pinned(new Buf());
    let at: u32 = statement.start;
    for (const modifier of fileInModifierList(this.syntax.file, fileInStmtModifiers(this.syntax.file, id))) {
      const flag = modifierKindFlag(modifier.kind);
      if (flag !== 0 && (droppedModifiers & flag) >>> 0 === flag) {
        text.add(this.text(at, modifier.pos).bytes());
        at = this.syntax.afterTrivia(this.syntax.tokenEnd(modifier.pos));
      }
    }
    text.add(this.text(at, statement.loc.end).bytes());
    return text.moved();
  }
}

const enum ImportedAsKind {
  Default,
  Namespace,
  Named,
}
type ImportedAs =
  | { readonly kind: ImportedAsKind.Default }
  | { readonly kind: ImportedAsKind.Namespace }
  | { readonly kind: ImportedAsKind.Named; readonly value: ImportSpecId };

const enum PieceKind {
  Text,
  Source,
}
type Piece =
  | { readonly kind: PieceKind.Text; readonly value: Pinned<Buf> }
  | { readonly kind: PieceKind.Source; readonly first: u32; readonly second: u32 };

class Declared implements Value {
  constructor(
    readonly bindings: Inline<Pinned<Vec<u32>>>,
    readonly names: Inline<Pinned<Vec<u32>>>,
    readonly statements: Inline<Pinned<Vec<StmtId>>>,
    public enumStatement: StmtId | null,
    public typeParameters: usize,
    public import_: [StmtId, ImportedAs] | null,
    public isAmbientValue: boolean,
    public isFunction: boolean,
    public isDefaultExpression: boolean,
  ) {}

  moved(): Declared {
    return new Declared(
      this.bindings.moved(),
      this.names.moved(),
      this.statements.moved(),
      this.enumStatement,
      this.typeParameters,
      this.import_,
      this.isAmbientValue,
      this.isFunction,
      this.isDefaultExpression,
    );
  }

  become(this: Pinned<Declared>, other: Declared): void {
    this.bindings.become(other.bindings);
    this.names.become(other.names);
    this.statements.become(other.statements);
    this.enumStatement = other.enumStatement;
    this.typeParameters = other.typeParameters;
    this.import_ = other.import_;
    this.isAmbientValue = other.isAmbientValue;
    this.isFunction = other.isFunction;
    this.isDefaultExpression = other.isDefaultExpression;
  }

  static default(): Declared {
    "use inline";
    return new Declared(
      /* bindings */ new Vec<u32>(),
      /* names */ new Vec<u32>(),
      /* statements */ new Vec<u32>(),
      /* enumStatement */ null,
      /* typeParameters */ 0,
      /* import_ */ null,
      /* isAmbientValue */ false,
      /* isFunction */ false,
      /* isDefaultExpression */ false,
    );
  }
}

class NamespaceObject implements Value {
  constructor(
    public name: Bytes,
    public variable: VarDecl,
    readonly members: Inline<Pinned<Vec<[Bytes, Bytes]>>>,
  ) {}

  moved(): NamespaceObject {
    return new NamespaceObject(this.name, this.variable, this.members.moved());
  }

  become(this: Pinned<NamespaceObject>, other: NamespaceObject): void {
    this.name = other.name;
    this.variable = other.variable;
    this.members.become(other.members);
  }
}

function reservedWords(): SplitIterator {
  "use inline";
  return split(WORDS, letters(" ")).moved();
}

const WORDS: Bytes = bytesOf(
  "any bigint boolean break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof never new null number object return string super switch symbol this throw true try typeof undefined unknown var void while with yield let static await intrinsic infer keyof readonly unique asserts abstract",
);

class Linked implements Value {
  constructor(
    readonly hoisted: Inline<Pinned<Buf>>,
    readonly ambientEnums: Inline<Pinned<HashSet<[usize, u32], typeof OfUsizeAndU323>>>,
    readonly ambientSignatures: Inline<Pinned<HashSet<[usize, u32], typeof OfUsizeAndU323>>>,
    readonly replacedStatements: Inline<Pinned<HashSet<[usize, u32], typeof OfUsizeAndU323>>>,
    readonly modulesOfUntypedValues: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly emittedEnums: Inline<Pinned<HashMap<[u32, u32], Pinned<Buf>, typeof OfU32AndU323>>>,
    readonly enumNames: Inline<Pinned<HashMap<[u32, u32], Pinned<Buf>, typeof OfU32AndU323>>>,
  ) {}

  moved(): Linked {
    return new Linked(
      this.hoisted.moved(),
      this.ambientEnums.moved(),
      this.ambientSignatures.moved(),
      this.replacedStatements.moved(),
      this.modulesOfUntypedValues.moved(),
      this.emittedEnums.moved(),
      this.enumNames.moved(),
    );
  }

  static default(): Linked {
    "use inline";
    return new Linked(
      /* hoisted */ new Buf(),
      /* ambientEnums */ HashSet.default2(OfUsizeAndU323),
      /* ambientSignatures */ HashSet.default2(OfUsizeAndU323),
      /* replacedStatements */ HashSet.default2(OfUsizeAndU323),
      /* modulesOfUntypedValues */ new Vec<Pinned<Buf>>(),
      /* emittedEnums */ HashMap.default2(OfU32AndU323),
      /* enumNames */ HashMap.default2(OfU32AndU323),
    );
  }
}

function link(
  written: Lasting<(Pinned<Written> | null)[]>,
  paths: Lasting<Bytes[]>,
  mapped: usize,
  output: Syntax,
  mappings: Pinned<Mappings>,
  bundle: Bundle,
): Linked {
  const map = pinned(HashMap.default2<Bytes, usize, typeof OfBytes4>(OfBytes4));
  for (let i = 0; i < paths.length; i++) {
    const k = paths[i];
    map.insert(k, i);
  }
  const declared = pinned(new Vec<Pinned<HashMap<Bytes, Pinned<Declared>, typeof OfBytes4, Records<Declared>>>>());
  declared.reserve(written.length);
  for (const item of written) declared.push(item !== null ? item.syntax.topLevelDeclarations() : HashMap.default2_2(OfBytes4));
  const generated = pinned(HashMap.default2<[u32, u32], u32, typeof OfU32AndU323>(OfU32AndU323));
  const all = mappings.entries.all();
  for (const [offset, source, original] of all) {
    generated.findOrInsert([source, original], offset);
  }
  const iter = pinned(reservedWords());
  const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  set.extend2Bytes(iter);
  const iterator: Pinned<SetIter<Bytes>> = new SetIter<Bytes>(set.all.all(), 0);
  const set2 = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const value = pinned(Buf.of(next));
    set2.insert(value);
  }
  const file = output.file;
  const pats = file.pats;
  const fns = file.fns;
  const exprs = output.file.exprs;
  const outputFile = output.file;
  const importSpecs = outputFile.importSpecs;
  const outputFileImports = outputFile.imports;
  const imports2 = outputFile.imports;
  const vec = pinned(new Vec<u32>());
  for (const pat of pats) {
    if (pat.kind.kind !== PatKindTag.Ident) continue;
    vec.push(pat.pos);
  }
  for (const fn of fns) {
    if (!atomIsSome(fn.name)) continue;
    const kind = fn.kind;
    if (!(kind === FnKind.Decl || kind === FnKind.Expr)) continue;
    vec.push(fn.namePos);
  }
  for (const classe of file.classes) {
    if (!atomIsSome(classe.name)) continue;
    vec.push(classe.namePos);
  }
  for (const expr of exprs) {
    if (expr.kind.kind !== ExprKindTag.Ident) continue;
    vec.push(expr.pos);
  }
  for (const importSpec of importSpecs) vec.push(importSpec.pos);
  for (const outputFileImport of outputFileImports) {
    if (!atomIsSome(outputFileImport.default_)) continue;
    vec.push(outputFileImport.defaultPos);
  }
  for (const item of imports2) {
    if (!atomIsSome(item.namespace)) continue;
    vec.push(item.namespacePos);
  }
  for (const value of vec.all()) {
    const word = pinned(Buf.of(output.word(value)));
    set2.insert(word);
  }
  for (const module of written) {
    if (module === null) continue;
    const types = module.types;
    if (types === null) continue;
    const targets = types.references.all();
    const set3 = pinned(HashSet.default2<u32, typeof OfU32>(OfU32));
    for (const target of targets) set3.insert(target[0]);
    for (const value of module.syntax.file.names) {
      if (!!value.isQualified()) continue;
      const result = value.pos();
      if (set3.has(result)) continue;
      const word = pinned(Buf.of(module.syntax.word(value.pos())));
      set2.insert(word);
    }
  }
  const nestedNames = pinned(new Vec<Pinned<HashSet<Bytes, typeof OfBytes4>>>());
  nestedNames.reserve(written.length);
  for (const item of written) nestedNames.push(item !== null ? item.syntax.nestedNames() : HashSet.default2(OfBytes4));
  for (const part of nestedNames.all()) {
    const iterator: Pinned<SetIter<Bytes>> = new SetIter<Bytes>(part.all.all(), 0);
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const value = pinned(Buf.of(next));
      set2.insert(value);
    }
  }
  const map2 = pinned(HashMap.default2<usize, usize, typeof OfUsize>(OfUsize));
  for (let i = 0; i < paths.length; i++) {
    const f = ([index, path]: [usize, Bytes]): [usize, usize] | null => {
      const declarationsPath = emittedDeclarationsPath(path);
      if (declarationsPath === null) return null;
      const mapIsSame = map.find(declarationsPath.bytes());
      if (mapIsSame === null) return null;
      return [index, map.rows.values.room[mapIsSame]];
    };
    const f2 = f([i, paths[i]]);
    if (f2 === null) continue;
    const [k, v] = f2;
    map2.insert(k, v);
  }
  const iterator2 = pinned(map2.iter<usize, usize>());
  const map3 = pinned(HashMap.default2<usize, usize, typeof OfUsize>(OfUsize));
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    const k = next[1];
    const v = next[0];
    map3.insert(k, v);
  }
  const declaringPlace = (index: usize, name: Bytes): [usize, Bytes] => {
    const declarations: usize | null = map2.get(index);
    const finish2 = map3.find(index);
    if (declarations !== null) {
      let placesIsSame: boolean = declared.room[declarations].has(name);
      if (placesIsSame) {
        const isSame2 = declared.room[index].find(name);
        const module = written[index];
        if (!(isSame2 !== null && module !== null)) {
          placesIsSame = false;
        } else {
          const found = declared.room[index].rows.values.room[isSame2];
          if (!(found.bindings.length > 0 && found.import_ === null && found.enumStatement === null)) {
            placesIsSame = false;
          } else {
            const binding = found.bindings.room[0];
            const all = found.bindings.all();
            let result: u32 | null = null;
            for (const item of all) {
              const k = index >>> 0;
              const x = generated.lookUp([k, item]);
              if (x !== undefined) {
                result = x;
                break;
              }
            }
            const bytes = result !== null ? output.word(result) : null;
            placesIsSame =
              !(bytes !== null && index < mapped) &&
              pinned(module.syntax.overloadSignatures(found)).length === 0 &&
              module.syntax.ambientVariable(binding, NOTHING, module.types) === null &&
              module.syntax.ambientFunction(binding, NOTHING) === null;
          }
        }
      }
      if (placesIsSame) return [declarations, name];
    }
    if (finish2 !== null) {
      const source = map3.rows.values.room[finish2];
      if (declared.room[source].has(name)) {
        const declaredPlaces = declared.room[source].rows.places;
        const state2 = fxBuildHasherBuildHasher();
        state2.writeUsize(name.length);
        state2.write(name);
        const declaredPlacesIsSame = declaredPlaces.find(state2.finish(), i => isSame(declared.room[source].rows.keys.room[i], name));
        const module = written[source];
        let holds: boolean;
        if (!(declaredPlacesIsSame !== null && module !== null)) {
          holds = false;
        } else {
          const found = declared.room[source].rows.values.room[declaredPlacesIsSame];
          if (!(found.bindings.length > 0 && found.import_ === null && found.enumStatement === null)) {
            holds = false;
          } else {
            const binding = found.bindings.room[0];
            const all = found.bindings.all();
            let result: u32 | null = null;
            for (const item of all) {
              const k = source >>> 0;
              const x = generated.lookUp([k, item]);
              if (x !== undefined) {
                result = x;
                break;
              }
            }
            const bytes: Bytes | null = result !== null ? output.word(result) : null;
            holds =
              !(bytes !== null && source < mapped) &&
              pinned(module.syntax.overloadSignatures(found)).length === 0 &&
              module.syntax.ambientVariable(binding, NOTHING, module.types) === null &&
              module.syntax.ambientFunction(binding, NOTHING) === null;
          }
        }
        if (!holds) return [source, name];
      }
    }
    return [index, name];
  };
  const placeOf2 = (target: Target): [usize, Bytes] | null => {
    if (target.kind === TargetKind.Declaration) {
      const { path, name } = target;
      const mapIsSame = map.lookUp(path);
      if (mapIsSame === undefined) return null;
      return declaringPlace(mapIsSame, kept(name));
    }
    return null;
  };
  const wanted = pinned(HashSet.default2<[usize, Bytes], typeof OfUsizeAndBytes3>(OfUsizeAndBytes3));
  const queue = pinned(new Vec<[usize, Bytes]>());
  const count = Math.min(written.length, mapped);
  for (let i = 0; i < count; i++) {
    const module = written[i];
    if (module === null) continue;
    const types = module.types;
    const moduleTypess: Lasting<Pinned<ModuleTypes>[]> = types !== null ? [types] : [];
    for (const part of moduleTypess) {
      for (const reference of part.references.all()) {
        const place = placeOf2(reference[1]);
        if (place === null) continue;
        queue.push(place);
      }
    }
  }
  const entryPoint = bundle.entryPoint;
  let x: usize | null;
  if (entryPoint !== null) {
    x = map.get(entryPoint);
  } else {
    x = null;
  }
  const written2 = x !== null ? written[x] : null;
  const entry = written2 !== null ? written2.types : null;
  const moduleTypess: Lasting<Pinned<ModuleTypes>[]> = entry !== null ? [entry] : [];
  for (const part of moduleTypess) {
    for (const export2 of part.exports.all()) {
      const place = placeOf2(export2[1]);
      if (place === null) continue;
      queue.push(place);
    }
  }
  const exportsOfEntry: Lasting<[Bytes, Target][]> = entry !== null ? entry.exports.all() : [];
  const count2 = Math.max(exportsOfEntry.length + 1 - 2, 0);
  const set3 = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (let i = 0; i < count2; i++) {
    const to = i + 2;
    const bytess = subarray(exportsOfEntry, i, to);
    if (!isSame(bytess[0][0], bytess[1][0])) continue;
    const to2 = i + 2;
    set3.insert(subarray(exportsOfEntry, i, to2)[0][0]);
  }
  const iterator3: Pinned<SetIter<Bytes>> = new SetIter<Bytes>(set3.all.all(), 0);
  for (let next = iterator3.next(); next !== null; next = iterator3.next()) {
    const value = pinned(Buf.of(next));
    set2.insert(value);
  }
  const augmentations = pinned(new Vec<[usize, u32]>());
  for (let i = mapped; i < written.length; i++) {
    const module = written[i];
    if (module === null) continue;
    const f = (module: Pinned<Written>): [Pinned<Written>, Pinned<ModuleTypes>] | null => {
      const types = module.types;
      if (types === null) return null;
      return [module, types];
    };
    const moduleF = f(module);
    if (moduleF === null) continue;
    const [moduleFModule, types] = moduleF;
    const file = moduleFModule.syntax.file;
    const range = file.body.range();
    const ids = file.ids;
    const [from, to] = range;
    for (let i2 = from; i2 < to; i2++) {
      const id = stmtIdFrom(ids[i2]);
      const kind = file.stmts[id].kind;
      done: {
        if (kind.kind === StmtKindTag.Module) {
          const declared = kind.value;
          const list = file.modules;
          const moduleName = (list !== null ? list.all() : [])[declared].name;
          if (moduleName.kind !== ModuleNameKind.Ident) break done;
        }
        continue;
      }
      augmentations.push([i, id]);
      for (const reference of types.references.all()) {
        if (!(file.stmts[id].start <= reference[0] && reference[0] < file.stmts[id].loc.end)) continue;
        const place = placeOf2(reference[1]);
        if (place === null) continue;
        queue.push(place);
      }
    }
  }
  while (queue.length > 0) {
    const place = queue.pop();
    if (!wanted.insert([place[0], kept(place[1])])) continue;
    const [index, name] = place;
    const placesIsSame = declared.room[index].find(name);
    const module = written[index];
    if (!(placesIsSame !== null && module !== null)) continue;
    const found = declared.room[index].rows.values.room[placesIsSame];
    const types = module.types;
    if (!(types !== null && index >= mapped)) continue;
    const all = found.statements.all();
    const enumStatement = found.enumStatement;
    const all2: Lasting<u32[]> = enumStatement !== null ? [enumStatement] : [];
    let ambient: Pinned<Vec<Piece>> | null;
    if (found.bindings.length > 0) {
      const binding = found.bindings.room[0];
      ambient = module.syntax.ambientVariable(binding, NOTHING, module.types) ?? module.syntax.ambientFunction(binding, NOTHING);
    } else {
      ambient = null;
    }
    const pieces: Lasting<Pinned<Vec<Piece>>[]> = ambient !== null ? [ambient] : [];
    const vec = pinned(new Vec<[u32, u32]>());
    for (const item of all) vec.push([module.syntax.file.stmts[item].start, module.syntax.file.stmts[item].loc.end]);
    for (const item of all2) vec.push([module.syntax.file.stmts[item].start, module.syntax.file.stmts[item].loc.end]);
    for (const part of pieces) {
      for (const piece of part.all()) {
        const x: [u32, u32] | null = piece.kind === PieceKind.Source ? [piece.first, piece.second] : null;
        if (x === null) continue;
        vec.push(x);
      }
    }
    const vecAll = vec.all();
    for (const [start, end] of vecAll) {
      for (const reference of types.references.all()) {
        if (!(start <= reference[0] && reference[0] < end)) continue;
        const place = placeOf2(reference[1]);
        if (place === null) continue;
        queue.push(place);
      }
    }
  }
  const topLevelValueNames = output.topLevelValueNames().all();
  const set4 = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (const topLevelValueName of topLevelValueNames) {
    const value = output.word(topLevelValueName);
    set4.insert(value);
  }
  const each = pinned(HashMap.default2<Bytes, Pinned<Buf>, typeof OfBytes4>(OfBytes4));
  const names = pinned(vecOf(madeTimes(written.length, () => pinned(each.clone_2()))));
  const each2 = pinned(HashMap.default2<Bytes, Bytes, typeof OfBytes4>(OfBytes4));
  const values = pinned(vecOf(madeTimes(written.length, (): Pinned<HashMap<Bytes, Bytes, typeof OfBytes4>> => each2.clone())));
  const imports = pinned(HashMap.default2<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>(OfBuf));
  const linked = pinned(Linked.default());
  const ambientValues = pinned(new Vec<[usize, Pinned<Vec<Piece>>]>());
  const unique = (name: Bytes, taken: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>): Pinned<Buf> => {
    let candidate: Pinned<Buf> = Buf.of(name);
    let number: i32 = 1;
    while (!taken.insert(candidate.clone())) {
      number = (number + 1) | 0;
      candidate = concat(name, bytesNear(String(number)));
    }
    return candidate;
  };
  for (let index = 0; index < written.length; index++) {
    const module = written[index];
    if (module === null) continue;
    const iterator = pinned(declared.room[index].iter<Pinned<Declared>, Declared, Records<Declared>>());
    const inOrder = pinned(new Vec<[Bytes, Pinned<Declared>]>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) inOrder.push([next[0], next[1]]);
    sharedSortByKey(
      inOrder.all(),
      given => {
        const found = given[1];
        const x = found.names.length > 0 ? found.names.room[0] : found.bindings.length > 0 ? found.bindings.room[0] : null;
        return x;
      },
      optionU32Cmp,
    );
    const bytess = inOrder.all();
    for (const [name, found] of bytess) {
      if (declaringPlace(index, kept(name))[0] !== index) {
        for (const statement of found.statements.all()) linked.replacedStatements.insert([index, statement]);
        continue;
      }
      const value = kept(name);
      const isWanted = wanted.has([index, value]);
      const all = found.bindings.all();
      let result: u32 | null = null;
      for (const item of all) {
        const k = index >>> 0;
        const x = generated.lookUp([k, item]);
        if (x !== undefined) {
          result = x;
          break;
        }
      }
      const inOutput = result !== null ? output.word(result) : null;
      if (inOutput !== null && index < mapped) {
        values.room[index].insert(name, inOutput);
        const enumStatement = found.enumStatement;
        if (enumStatement === null) {
          names.room[index].insert_4<Pinned<Buf>>(name, Buf.of(inOutput));
          continue;
        }
        linked.ambientEnums.insert([index, enumStatement]);
        const ambient = unique(name, set2);
        for (const binding of found.bindings.all()) {
          const v = pinned(ambient.clone());
          const k = index >>> 0;
          linked.emittedEnums.insert_4<Pinned<Buf>>([k, binding], v);
        }
        const file = module.syntax.file;
        const all = found.names.all();
        const members = pinned(new Vec<Pinned<Buf>>());
        for (const part of all) {
          const list = file.enums;
          const enums: Lasting<Enum[]> = list !== null ? list.all() : [];
          for (const part2 of enums) {
            if (part2.namePos !== part) continue;
            const from = part2.members.start;
            const end = (part2.members.start + part2.members.len) >>> 0;
            for (let i = from; i < end; i++) {
              const id = enumMemberIdFrom(i);
              const list = file.enumMembers;
              const member = (list !== null ? list.all() : [])[id];
              if (!(member.nameKind === NameKind.Identifier && atomIsSome(member.name))) continue;
              const moduleMember = module.syntax.word(member.pos);
              if (set.has(moduleMember)) continue;
              members.push(
                concat(letters("export type "), moduleMember, letters(" = "), ambient.bytes(), letters("."), moduleMember, letters(";")),
              );
            }
          }
        }
        const stmts = output.file.stmts;
        let holds: boolean = false;
        for (let item = 0; item < stmts.length; item++) {
          const statement = stmts[item];
          const kind = statement.kind;
          if (kind.kind === StmtKindTag.Var) {
            const declarations = kind.value;
            let modifiersToFlags2: boolean =
              (fileInModifiersToFlags(output.file, fileInStmtModifiers(output.file, item >>> 0)) & FLAGS_EXPORT) >>> 0 === FLAGS_EXPORT;
            if (modifiersToFlags2) {
              const from = declarations.start;
              const end = (declarations.start + declarations.len) >>> 0;
              modifiersToFlags2 = anyFrom(from, end, i => {
                return isSame(output.word(output.file.pats[output.file.varDecls[varDeclIdFrom(i)].pat].pos), inOutput);
              });
            }
            if (modifiersToFlags2) {
              holds = true;
              break;
            }
          }
        }
        const export_ = holds ? letters("export ") : NOTHING;
        const buf = pinned(new Buf());
        let isFirst = true;
        for (const member of members.all()) {
          if (!isFirst) buf.push(ch(" "));
          isFirst = false;
          buf.add(member.bytes());
        }
        linked.hoisted.add(
          concat(
            export_,
            letters("type "),
            inOutput,
            letters(" = "),
            ambient.bytes(),
            letters(";\n"),
            export_,
            letters("declare namespace "),
            inOutput,
            letters(" { "),
            buf.bytes(),
            letters(" }\n"),
          ).bytes(),
        );
        names.room[index].insert_4<Pinned<Buf>>(name, ambient);
        continue;
      }
      if (found.isDefaultExpression || (!isWanted && (index >= mapped || found.statements.length === 0))) continue;
      const foundImport = found.import_;
      if (foundImport !== null) {
        const [statement, importedAs] = foundImport;
        const file = module.syntax.file;
        const moduleStatement = module.syntax.file.stmts[statement];
        const kind = moduleStatement.kind;
        if (kind.kind !== StmtKindTag.Import) continue;
        const import_ = kind.value;
        const from = file.imports[import_].clauseEnd;
        const to = moduleStatement.loc.end;
        const tail = trimAscii(cut(module.syntax.text, from, to));
        const quote = indexOfAny(tail, letters("\"'"));
        const isRelative = quote !== null && holdsFor(quote + 1, at => at < tail.length && (tail[at] === 46 || tail[at] === 47));
        if (isRelative && found.statements.length === 0) continue;
        if (isRelative) {
          names.room[index].insert_4<Pinned<Buf>>(name, unique(name, set2));
          continue;
        }
        let imported: Bytes;
        switch (importedAs.kind) {
          case ImportedAsKind.Default:
            imported = letters("default");
            break;
          case ImportedAsKind.Namespace:
            imported = letters("*");
            break;
          case ImportedAsKind.Named: {
            const specifier = importedAs.value;
            imported = module.syntax.word(file.importSpecs[specifier].importedPos);
            break;
          }
        }
        const key = pinned(concat(imported, letters(" "), tail));
        const known = imports.lookUp(key);
        if (known !== undefined) {
          names.room[index].insert_4<Pinned<Buf>>(name, known.clone());
          continue;
        }
        const local = unique(name, set2);
        let clause: Pinned<Buf>;
        switch (importedAs.kind) {
          case ImportedAsKind.Default:
            clause = local.clone();
            break;
          case ImportedAsKind.Namespace:
            clause = concat(letters("* as "), local.bytes());
            break;
          case ImportedAsKind.Named:
            if (isSame(imported, local.bytes())) {
              clause = concat(letters("{ "), imported, letters(" }"));
              break;
            }
            clause = concat(letters("{ "), imported, letters(" as "), local.bytes(), letters(" }"));
            break;
        }
        const semicolon = endsWithText(tail, ";") ? NOTHING : letters(";");
        linked.hoisted.add(concat(letters("import type "), clause.bytes(), letters(" "), tail, semicolon, letters("\n")).bytes());
        imports.insert_4<Pinned<Buf>>(key, local.clone());
        names.room[index].insert_4<Pinned<Buf>>(name, local);
        continue;
      }
      if (found.isAmbientValue && found.bindings.length === 0) {
        if (!map3.has(index)) {
          if (!set4.has(name)) {
            set2.insert(Buf.of(name));
            names.room[index].insert_4<Pinned<Buf>>(name, Buf.of(name));
            continue;
          }
        }
      }
      const local = unique(name, set2);
      const enumStatement = found.enumStatement;
      if (enumStatement !== null) {
        linked.ambientEnums.insert([index, enumStatement]);
      } else {
        const signatures = pinned(module.syntax.overloadSignatures(found));
        if (signatures.length !== 0) {
          for (const signature of signatures.all()) linked.ambientSignatures.insert([index, signature]);
        } else {
          let pieces: Pinned<Vec<Piece>> | null;
          if (found.bindings.length > 0) {
            const binding = found.bindings.room[0];
            pieces =
              module.syntax.ambientVariable(binding, local.bytes(), module.types) ?? module.syntax.ambientFunction(binding, local.bytes());
          } else {
            pieces = null;
          }
          if (pieces !== null) {
            ambientValues.push([index, pieces]);
          } else if (found.bindings.length !== 0) {
            linked.modulesOfUntypedValues.push(Buf.of(paths[index]));
            const end = found.typeParameters;
            const parameters2 = pinned(new Vec<Pinned<Buf>>());
            parameters2.reserve(end);
            for (let i = 0; i < end; i++) {
              parameters2.push(Buf.ofText(`T${i} = any`));
            }
            let parameters: Pinned<Buf>;
            if (parameters2.length === 0) {
              parameters = new Buf();
            } else {
              const buf = pinned(new Buf());
              let isFirst = true;
              for (const item of parameters2.all()) {
                if (!isFirst) buf.addShort(0x202cn, 2);
                isFirst = false;
                buf.add(item.bytes());
              }
              parameters = concat(letters("<"), buf.bytes(), letters(">"));
            }
            if (found.isFunction) {
              linked.hoisted.add(
                concat(letters("declare function "), local.bytes(), parameters.bytes(), letters("(...parameters: any[]): any;\n")).bytes(),
              );
            } else {
              linked.hoisted.add(concat(letters("declare const "), local.bytes(), letters(": any;\n")).bytes());
            }
            if (found.statements.length === 0 && !found.isFunction)
              linked.hoisted.add(concat(letters("type "), local.bytes(), parameters.bytes(), letters(" = any;\n")).bytes());
          }
        }
      }
      names.room[index].insert_4<Pinned<Buf>>(name, local);
    }
  }
  const namespaceObjects = pinned(HashMap.default2<Bytes, Bytes, typeof OfBytes4>(OfBytes4));
  const objects = pinned(output.namespaceObjects());
  const matchedObjects = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  const namespaceObjects2 = objects.all();
  const namespaceObjects3 = objects.all();
  const namespaceObjects4 = objects.all();
  const vec2 = pinned(new Vec<Pinned<NamespaceObject>>());
  for (const item of namespaceObjects2) vec2.push(item);
  for (const item of namespaceObjects3) vec2.push(item);
  for (const item of namespaceObjects4) vec2.push(item);
  for (const object of vec2.all()) {
    if (matchedObjects.has(object.name)) continue;
    let best: Pinned<ModuleTypes> | null = null;
    let top: usize | null = null;
    for (const item of written) {
      if (item === null) continue;
      const types = item.types;
      if (types === null) continue;
      const bytess = types.exports.all();
      const map2 = pinned(HashMap.default2<Bytes, Target, typeof OfBytes4>(OfBytes4));
      for (const [k, v] of bytess) map2.insert(k, v);
      if (object.members.length === 0) continue;
      const objectBytess = object.members.all();
      let found: boolean = true;
      for (const [name, local] of objectBytess) {
        const isSame2 = map2.find(name);
        let bytes: Bytes | null;
        if (isSame2 !== null) {
          const f = (target: Target): Bytes | null => {
            if (target.kind === TargetKind.Declaration) {
              const { path, name } = target;
              const mapIsSame = map.lookUp(path);
              if (mapIsSame === undefined) return null;
              return values.room[mapIsSame].get(name);
            }
            const path = target.path;
            return namespaceObjects.get(path);
          };
          bytes = f(map2.rows.values.room[isSame2]);
        } else {
          bytes = null;
        }
        if (!(bytes !== null && isSame(bytes, local))) {
          found = false;
          break;
        }
      }
      if (!found) continue;
      const key = types.exports.length;
      if (top === null || orderOf(key, top) < 0) {
        best = types;
        top = key;
      }
    }
    if (best === null) continue;
    namespaceObjects.insert(best.path, object.name);
    matchedObjects.insert(object.name);
    const bytess = object.members.all();
    const set2 = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const item of bytess) set2.insert(item[0]);
    const typesBytess = best.exports.all();
    const onlyTypes = pinned(new Vec<Pinned<Buf>>());
    for (const item of typesBytess) {
      const all = item[0];
      if (set2.has(all)) continue;
      const target = item[1];
      const place = placeOf2(target);
      let x: boolean | null;
      if (place !== null) {
        const [index, name] = place;
        const found = declared.room[index].lookUp(name);
        if (found !== undefined) {
          x = found.bindings.length === 0 && !found.isAmbientValue;
        } else {
          x = null;
        }
      } else {
        x = null;
      }
      if (!(x ?? false)) continue;
      const f = ([all, target]: [Bytes, Target]): [Bytes, Pinned<Buf>] | null => {
        const place = placeOf2(target);
        let buf: Pinned<Buf> | null;
        if (place !== null) {
          const all = place[1];
          buf = names.room[place[0]].get(all);
        } else {
          buf = null;
        }
        if (buf === null) return null;
        return [all, buf];
      };
      const f2 = f(item);
      if (f2 === null) continue;
      const [name, local] = f2;
      onlyTypes.push(isSame(local.bytes(), name) ? local.clone() : concat(local.bytes(), letters(" as "), name));
    }
    if (onlyTypes.length !== 0) {
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const onlyType of onlyTypes.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(onlyType.bytes());
      }
      linked.hoisted.add(
        concat(letters("declare namespace "), object.name, letters(" { export type { "), buf.bytes(), letters(" }; }\n")).bytes(),
      );
    }
  }
  const outerScope = unique(letters("outer"), set2);
  const shadowed = pinned(new Vec<Pinned<Buf>>());
  const namespaceObjects5 = objects.all();
  const map4 = pinned(HashMap.default2<Bytes, Pinned<Buf>, typeof OfBytes4>(OfBytes4));
  for (const item of namespaceObjects5) {
    const k = item.name;
    const v = unique(item.name, set2);
    map4.insert_4<Pinned<Buf>>(k, v);
  }
  const pendingPairs = pinned(new Vec<Bytes>());
  const allEdits = pinned(new Vec<Pinned<Vec<[u32, u32, Pinned<Buf>]>>>());
  for (let index = 0; index < written.length; index++) {
    const module = written[index];
    const edits = pinned(new Vec<[u32, u32, Pinned<Buf>]>());
    if (module !== null) {
      const f = (module: Pinned<Written>): [Pinned<Written>, Pinned<ModuleTypes>] | null => {
        const types = module.types;
        if (types === null) return null;
        return [module, types];
      };
      const written = f(module);
      if (written !== null) {
        const [module, types] = written;
        const syntax = module.syntax;
        const targets = types.references.all();
        const map2 = pinned(HashMap.default2<u32, Target, typeof OfU32>(OfU32));
        for (const [k, v] of targets) map2.insert(k, v);
        const list = syntax.file.names;
        const startOfImportType = pinned(HashMap.default2<u32, u32, typeof OfU32>(OfU32));
        for (const node of syntax.file.types) {
          const kind = node.kind;
          if (kind.kind === TypeNodeKindTag.Import && !kind.isTypeof) {
            const name = kind.name;
            const at = name.start;
            if (at < list.length && !name.isEmpty()) {
              const first = list[at];
              startOfImportType.insert(first.pos(), node.pos);
            }
          }
        }
        for (let number = 0; number < list.length; number++) {
          const name = list[number];
          const at = name.pos();
          const end = syntax.tokenEnd(name.pos());
          const finish = startOfImportType.find(at);
          const importType = finish !== null ? startOfImportType.rows.values.room[finish] : null;
          if (name.isQualified() && importType === null) continue;
          const target = map2.get(at);
          if (target !== null && target.kind === TargetKind.Declaration) {
            const place = placeOf2(target);
            if (place !== null) {
              const all = place[1];
              const buf = names.room[place[0]].get(all);
              if (buf !== null) {
                let holds: boolean = importType !== null;
                if (!holds) {
                  const word = syntax.word(at);
                  holds = !isSame(buf.bytes(), word);
                }
                const new_ = holds ? buf : null;
                if (new_ !== null) edits.push([importType ?? at, end, new_.clone()]);
              }
            }
          } else if (target !== null && target.kind === TargetKind.Module) {
            const path = target.path;
            let last = name;
            let module: Bytes = path;
            let member: Name | null = null;
            const from = number + 1;
            for (let i = from; i < list.length; i++) {
              const next = list[i];
              if (!next.isQualified()) break;
              const result = next.pos();
              const target = map2.get(result);
              if (target !== null && target.kind === TargetKind.Module) {
                const path = target.path;
                last = next;
                module = path;
              } else {
                member = next as Name | null;
                break;
              }
            }
            let new_: Pinned<Buf> | null;
            if (member !== null) {
              const result = member.pos();
              const target = map2.lookUp(result);
              let buf: Pinned<Buf> | null;
              if (target !== undefined) {
                const place = placeOf2(target);
                if (place !== null) {
                  const all = place[1];
                  buf = names.room[place[0]].get(all);
                } else {
                  buf = null;
                }
              } else {
                buf = null;
              }
              new_ = buf !== null ? buf.clone() : null;
            } else {
              const object = namespaceObjects.lookUp(module);
              if (object !== undefined) {
                pendingPairs.push(object);
                new_ = map4.rows.values.room[map4.find(object)!].clone();
              } else {
                new_ = null;
              }
            }
            if (new_ !== null) edits.push([importType ?? at, syntax.tokenEnd((member ?? last).pos()), new_]);
          }
        }
        const exprs = syntax.file.exprs;
        for (let i = 0; i < exprs.length; i++) {
          const expr = exprs[i];
          if (!isInside(module.typeRanges.all(), expr.pos)) continue;
          const kind = expr.kind;
          if (kind.kind === ExprKindTag.Ident) {
            const target = map2.lookUp(expr.pos);
            let buf: Pinned<Buf> | null;
            if (target !== undefined) {
              const place = placeOf2(target);
              if (place !== null) {
                const all = place[1];
                buf = names.room[place[0]].get(all);
              } else {
                buf = null;
              }
            } else {
              buf = null;
            }
            if (buf !== null) {
              const word = syntax.word(expr.pos);
              const new_ = !isSame(buf.bytes(), word) ? buf : null;
              if (new_ !== null) edits.push([expr.pos, expr.end, new_.clone()]);
            }
          } else if (kind.kind === ExprKindTag.Dot) {
            const obj = kind.obj;
            const namePos = fileInNamePos(syntax.file, i >>> 0);
            let isRelative: boolean;
            if (obj < syntax.file.exprs.length) {
              const object = syntax.file.exprs[obj];
              const target: Target | null = map2.get(object.pos);
              isRelative = target !== null && target.kind === TargetKind.Module;
            } else {
              isRelative = false;
            }
            const finish = map2.lookUp(namePos);
            let new_: Pinned<Buf> | null;
            if (finish !== undefined) {
              const target = finish;
              const place = placeOf2(target);
              if (place !== null) {
                const all = place[1];
                new_ = names.room[place[0]].get(all);
              } else {
                new_ = null;
              }
            } else {
              new_ = null;
            }
            if (new_ !== null && isRelative) edits.push([expr.pos, syntax.tokenEnd(namePos), new_.clone()]);
          }
        }
        const bytess = types.augmentedModules.all();
        for (const [start, path] of bytess) {
          const augmented = map.lookUp(path);
          if (augmented === undefined) continue;
          const result = syntax.file.stmts.find(item => item.start === start) ?? null;
          const stmtKind = result !== null ? result.kind : null;
          if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Module)) continue;
          const declared = stmtKind.value;
          const list = syntax.file.modules;
          const pair = (list !== null ? list.all() : [])[declared].body.range();
          const ids = syntax.file.ids;
          const [from, to] = pair;
          for (let i = from; i < to; i++) {
            const inner = syntax.file.stmts[stmtIdFrom(ids[i])];
            const kind = inner.kind;
            let at: u32;
            switch (kind.kind) {
              case StmtKindTag.Interface: {
                const interface_ = kind.value;
                at = syntax.file.interfaces[interface_].namePos;
                break;
              }
              case StmtKindTag.Module: {
                const module = kind.value;
                const list = syntax.file.modules;
                at = (list !== null ? list.all() : [])[module].namePos;
                break;
              }
              case StmtKindTag.Class: {
                const class_ = kind.value;
                at = syntax.file.classes[class_].namePos;
                break;
              }
              case StmtKindTag.Enum: {
                const declared = kind.value;
                const list = syntax.file.enums;
                at = (list !== null ? list.all() : [])[declared].namePos;
                break;
              }
              case StmtKindTag.Fn: {
                const function_ = kind.value;
                at = syntax.file.fns[function_].namePos;
                break;
              }
              default:
                continue;
            }
            const [place, name] = declaringPlace(augmented, kept(syntax.word(at)));
            const new_ = names.room[place].lookUp(name);
            if (new_ !== undefined) {
              edits.push([at, syntax.tokenEnd(at), new_.clone()]);
            }
          }
        }
        for (const local of types.locals.all()) {
          if (index >= mapped) continue;
          const [at, binding] = local;
          const k = index >>> 0;
          const x = generated.lookUp([k, binding]);
          const bytes: Bytes | null = x !== undefined ? output.word(x) : null;
          const new_ = bytes !== null ? (!isSame(bytes, syntax.word(at)) ? bytes : null) : null;
          if (new_ !== null) edits.push([at, syntax.tokenEnd(at), Buf.of(new_)]);
        }
        for (const global of types.globals.all()) {
          const value = syntax.word(global);
          if (!set4.has(value)) continue;
          edits.push([global, global, Buf.ofText("globalThis.")]);
        }
        for (const at of types.enumObjects.all()) {
          const target = map2.lookUp(at);
          let new_: Pinned<Buf> | null;
          if (target !== undefined) {
            const place = placeOf2(target);
            if (place !== null) {
              const all = place[1];
              new_ = names.room[place[0]].get(all);
            } else {
              new_ = null;
            }
          } else {
            new_ = null;
          }
          if (new_ !== null) linked.enumNames.insert_4<Pinned<Buf>>([index >>> 0, at], new_.clone());
        }
        const iterator = pinned(declared.room[index].iter<Pinned<Declared>, Declared, Records<Declared>>());
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          const [name, found] = next;
          const placesIsSame = names.room[index].find(name);
          if (placesIsSame !== null && !isSame(names.room[index].rows.values.room[placesIsSame].bytes(), name)) {
            const new_ = names.room[index].rows.values.room[placesIsSame];
            for (const name of found.names.all()) {
              if (!(isInside(module.typeRanges.all(), name) || found.enumStatement !== null)) continue;
              edits.push([name, syntax.tokenEnd(name), new_.clone()]);
            }
          }
        }
        sharedSort_U32AndU32AndVecU8(edits.all());
        edits.dedup((x, y) => x[0] === y[0]);
        const bufs = edits.all();
        for (let i = 0; i < bufs.length; i++) {
          const all = bufs[i][2];
          if (!nestedNames.room[index].has(all.bytes())) continue;
          const room = pinned(
            new Values<Bytes, Pinned<Declared>, Declared>(declared.room[index].iter<Pinned<Declared>, Declared, Records<Declared>>()),
          );
          let found: boolean = false;
          for (;;) {
            const next = room.next<Pinned<Declared>, Declared>();
            if (next === null) break;
            const x = bufs[i][0];
            if (next.names.all().includes(x)) {
              found = true;
              break;
            }
          }
          if (!!found) continue;
          shadowed.push(bufs[i][2].clone());
          bufs[i] = [bufs[i][0], bufs[i][1], pinned(concat(outerScope.bytes(), letters("."), bufs[i][2].bytes()))];
        }
      }
    }
    allEdits.push(edits);
  }
  sharedSort(shadowed.all());
  shadowed.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  if (shadowed.length !== 0) {
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const item of shadowed.all()) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(item.bytes());
    }
    linked.hoisted.add(
      concat(letters("declare namespace "), outerScope.bytes(), letters(" { export type { "), buf.bytes(), letters(" }; }\n")).bytes(),
    );
  }
  const declaredPairs = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  while (pendingPairs.length > 0) {
    const name = pendingPairs.pop();
    const objectsObject: Pinned<NamespaceObject> | null = objects.all().find(item => isSame(item.name, name)) ?? null;
    if (!(objectsObject !== null && declaredPairs.insert(name))) continue;
    const bytess = objectsObject.members.all();
    const members = pinned(new Vec<Pinned<Buf>>());
    members.reserve(bytess.length);
    for (const [name, local] of bytess) {
      const twin = map4.lookUp(local);
      let buf: Pinned<Buf>;
      if (twin !== undefined) {
        pendingPairs.push(local);
        buf = concat(name, letters(": typeof "), twin.bytes());
      } else {
        buf = concat(name, letters(": typeof "), local);
      }
      members.push(buf);
    }
    const all = map4.rows.values.room[map4.find(name)!];
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const member of members.all()) {
      if (!isFirst) buf.addShort(0x203bn, 2);
      isFirst = false;
      buf.add(member.bytes());
    }
    linked.hoisted.add(concat(letters("declare const "), all.bytes(), letters(": { "), buf.bytes(), letters(" };\n")).bytes());
  }
  const exported = pinned(output.exportedNames());
  const moduleTypess2: Lasting<Pinned<ModuleTypes>[]> = entry !== null ? [entry] : [];
  for (const part of moduleTypess2) {
    const bytess = part.exports.all();
    for (const [name, target] of bytess) {
      if (exported.has(name)) {
        if (set3.has(name) && target.kind === TargetKind.Declaration) {
          const place = placeOf2(target);
          let declared2: Pinned<Declared> | null;
          if (place !== null) {
            const all = place[1];
            declared2 = declared.room[place[0]].get(all);
          } else {
            declared2 = null;
          }
          const isGeneric = declared2 === null || declared2.typeParameters > 0;
          const placeOf22 = placeOf2(target);
          let local: Pinned<Buf> | null;
          if (placeOf22 !== null) {
            const all = placeOf22[1];
            local = names.room[placeOf22[0]].get(all);
          } else {
            local = null;
          }
          if (local !== null && !isGeneric) {
            linked.hoisted.add(concat(letters("export type "), name, letters(" = "), local.bytes(), letters(";\n")).bytes());
          }
        }
      }
      const place = placeOf2(target);
      let buf: Pinned<Buf> | null;
      if (place !== null) {
        const all = place[1];
        buf = names.room[place[0]].get(all);
      } else {
        buf = null;
      }
      if (buf === null) continue;
      const local: Pinned<Buf> | null = !exported.has(name) ? buf : null;
      if (local === null) continue;
      const clause = isSame(local.bytes(), name) ? pinned(local.clone()) : pinned(concat(local.bytes(), letters(" as "), name));
      linked.hoisted.add(concat(letters("export type { "), clause.bytes(), letters(" };\n")).bytes());
    }
  }
  const iterator4: Pinned<SetIter<[usize, Bytes]>> = new SetIter<[usize, Bytes]>(wanted.all.all(), 0);
  for (let next: [usize, Bytes] | null = iterator4.next(); next !== null; next = iterator4.next()) {
    const [index, name] = next;
    if (index >= mapped) {
      const found = declared.room[index].lookUp(name);
      if (found !== undefined) {
        const all = found.statements.all();
        const enumStatement = found.enumStatement;
        const all2: Lasting<u32[]> = enumStatement !== null ? [enumStatement] : [];
        for (const item of all) {
          if (!!linked.replacedStatements.has([index, item])) {
            continue;
          }
          augmentations.push([index, item]);
        }
        for (const item of all2) {
          if (!!linked.replacedStatements.has([index, item])) {
            continue;
          }
          augmentations.push([index, item]);
        }
      }
    }
  }
  const iterator5: Pinned<SetIter<[usize, u32]>> = new SetIter<[usize, u32]>(linked.ambientSignatures.all.all(), 0);
  for (let next: [usize, u32] | null = iterator5.next(); next !== null; next = iterator5.next()) augmentations.push([next[0], next[1]]);
  sharedSort_UsizeAndStmtId(augmentations.all());
  augmentations.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  const bufs = allEdits.all();
  const count3 = Math.min(written.length, bufs.length);
  for (let i = 0; i < count3; i++) {
    const edits = bufs[i];
    const module = written[i];
    if (module !== null) module.edits.become(edits);
  }
  const declarations = pinned(new Buf());
  const augmentationsAll = augmentations.all();
  for (const [index, statement] of augmentationsAll) {
    const module = written[index];
    if (module === null) continue;
    const list = module.syntax.file.commentDirectives;
    const commentDirectives: Lasting<CommentDirective[]> = list !== null ? list.all() : [];
    if (commentDirectives.some(x => module.syntax.afterTrivia(x.end) === module.syntax.file.stmts[statement].start))
      declarations.addText("// @ts-ignore\n");
    let holds: boolean = linked.ambientEnums.has([index, statement]);
    if (!holds) {
      holds = linked.ambientSignatures.has([index, statement]);
    }
    if (holds) declarations.addShort(0x206572616c636564n, 8);
    declarations.add(
      (
        module.mergedAugmentationText(module.syntax.file.stmts[statement]) ??
        pinned(module.statementText(statement, FLAGS_EXPORT | FLAGS_DEFAULT))
      ).bytes(),
    );
    declarations.push(10);
  }
  const pieces = ambientValues.all();
  for (const [index, pieces2] of pieces) {
    const module = written[index];
    if (module === null) continue;
    for (const piece of pieces2.all()) {
      if (piece.kind === PieceKind.Text) {
        const text = piece.value;
        declarations.add(text.bytes());
      } else {
        const { first: start, second: end } = piece;
        declarations.add(module.text(start, end).bytes());
      }
    }
  }
  const linkedX = pinned(linked.hoisted.taken());
  const buf = pinned(new Buf());
  for (const item of [declarations, linkedX] as const) buf.add(item.bytes());
  linked.hoisted.become(buf);
  return linked.moved();
}

function withComparisonsInParentheses(
  session: Pinned<Session>,
  atoms: Pinned<Interner>,
  path: Bytes,
  javascript: Bytes,
  mappings: Pinned<Mappings>,
): [Pinned<Buf>, Pinned<FileInInArena>] {
  const typescriptPath = pinned(concat(path, letters(".ts")));
  let text: Pinned<Buf> = Buf.of(javascript);
  for (;;) {
    let asTypescript: Pinned<FileInInArena> | ThrownTypedFilesError;
    try {
      asTypescript = parse(session, atoms, typescriptPath.bytes(), text.bytes());
    } catch (e) {
      if (!(e instanceof ThrownTypedFilesError)) throw e;
      asTypescript = e;
    }
    let typeArguments: Pinned<Vec<u32>> | null;
    if (!(asTypescript instanceof ThrownTypedFilesError)) {
      const syntax: Syntax = new Syntax(asTypescript, text.bytes());
      typeArguments = syntax.typeArgumentsInExpressions();
    } else {
      typeArguments = null;
    }
    if (typeArguments !== null && typeArguments.length === 0) {
      if (asTypescript instanceof ThrownTypedFilesError) throw asTypescript;
      return [text, asTypescript];
    }
    const asJavascript = parseAs(ScriptKind.Js, session, atoms, path, text.bytes());
    const comparisons = pinned(new Syntax(asJavascript, text.bytes()).comparisons(typeArguments !== null ? typeArguments.all() : null));
    if (comparisons.length === 0) {
      let offset: u32;
      if (asTypescript instanceof ThrownTypedFilesError && asTypescript.error.kind === TypedFilesErrorKind.NotTypeScript) {
        const asTypescriptOffset = asTypescript.error.offset;
        offset = asTypescriptOffset;
      } else {
        offset = typeArguments !== null ? typeArguments.room[0] : 0;
      }
      throw new ThrownTypedFilesError({ kind: TypedFilesErrorKind.NotTypeScript, path: typescriptPath, offset });
    }
    const insertions = pinned(new Insertions(new Vec<[u32, Order, usize, Pinned<Buf>]>()));
    const all = comparisons.all();
    for (const [start, end] of all) {
      insertions.add(start, { kind: OrderKind.Open, value: 0 }, Buf.ofText("("));
      insertions.add(end, { kind: OrderKind.Close, value: 0 }, Buf.ofText(")"));
    }
    const comparisonsAll = comparisons.all();
    const offsets = pinned(new Vec<u32>());
    for (const part of comparisonsAll) {
      for (const item of [part[0], part[1]] as const) offsets.push(item);
    }
    sortPart(offsets.room, 0, offsets.length, (x, y) => orderOf(x, y));
    mappings.moveBehind(offsets.all());
    text = insertions.withApply(text.bytes());
  }
}

function addTypes(path: Bytes, javascript: Bytes, mappings: Bytes, sources: Lasting<Source[]>, bundle: Bundle): TypedText {
  using session = pinned(Session.new());
  const atoms = Interner.newIn(session);
  const mappings2 = pinned(Mappings.decode(mappings, javascript, sources));
  const withComparisons = withComparisonsInParentheses(session, atoms, path, javascript, mappings2);
  const withComparisonsJavascript = withComparisons[0];
  let outputFile = withComparisons[1];
  const javascript2 = withComparisonsJavascript.bytes();
  const lineBreaks = pinned(new Syntax(outputFile, javascript2).missingLineBreaks());
  const insertions = pinned(new Insertions(new Vec<[u32, Order, usize, Pinned<Buf>]>()));
  for (const offset of lineBreaks.all()) insertions.add(offset, { kind: OrderKind.Line }, Buf.ofText("\n"));
  const buffer = pinned(insertions.withApply(javascript2));
  const bufferJavascript = buffer.bytes();
  if (lineBreaks.length !== 0) {
    mappings2.moveBehind(lineBreaks.all());
    outputFile = parse(session, atoms, concat(path, letters(".ts")).bytes(), bufferJavascript);
  }
  const output = new Syntax(outputFile, bufferJavascript);
  const modules = bundle.modules;
  const texts = mappedList<Source, [Bytes, Bytes, Pinned<ModuleTypes> | null]>(sources, item => [
    item.path,
    item.text,
    modules.find(item2 => isSame(item2.path, item.path)) ?? null,
  ]);
  for (const module of modules) {
    if (!!sources.some(x => isSame(x.path, module.path))) continue;
    texts.push([module.path, module.text, module]);
  }
  for (const emittedDeclaration of bundle.emittedDeclarations) {
    if (!!sources.some(x => isSame(x.path, emittedDeclaration.path))) continue;
    texts.push([emittedDeclaration.path, emittedDeclaration.text, emittedDeclaration]);
  }
  const files = pinned(new Vec<Pinned<FileInInArena> | null>());
  const bytess = texts.all();
  for (const [path, text] of bytess) files.push(isTypescript(path) ? parse(session, atoms, path, text) : null);
  const written = pinned(new Vec<Pinned<Written> | null>());
  const sourceSlots = pinned(
    HashMap.default2<[Place, u32, u32], Slot, typeof OfTypedFilesPlaceAndU32AndU32>(OfTypedFilesPlaceAndU32AndU32),
  );
  const optionalParameterProperties = pinned(HashMap.default2<[u32, u32], [u32, boolean], typeof OfU32AndU323>(OfU32AndU323));
  const fileIns = files.all();
  const textsBytess = texts.all();
  const count = Math.min(fileIns.length, textsBytess.length);
  for (let index = 0; index < count; index++) {
    const item = textsBytess[index];
    const file = fileIns[index];
    const [, text, types] = item;
    if (file === null) {
      written.push(null);
      continue;
    }
    const syntax: Syntax = new Syntax(file, text);
    const typeRanges = pinned(syntax.typeOnlyDeclarations());
    const declarations = pinned(typedFilesMerged(typeRanges.clone()));
    for (const slot of outermostOnly(syntax.slots(), typeRanges.all()).all()) {
      sourceSlots.insert([slot.place, index >>> 0, slot.key], slot);
      typeRanges.push([slot.start, slot.end]);
    }
    typeRanges.add(syntax.castTypeSpans().all());
    const params = file.params;
    const paramsCount = params.length;
    for (let i = 0; i < paramsCount; i++) {
      const parameter = params[i];
      if ((parameter.flags & FLAGS_PARAMETER_PROPERTY) === 0) continue;
      const binding = syntax.bindingSlot(parameter.pat, parameter.ty, (parameter.flags & FLAGS_OPTIONAL) !== 0);
      if (binding === null) continue;
      sourceSlots.insert([Place.MemberType, index >>> 0, binding.key], new Slot(Place.MemberType, binding.key, binding.start, binding.end));
      const annotation = typeNodeIdSome(parameter.ty);
      if (annotation !== null && (parameter.flags & FLAGS_OPTIONAL) !== 0) {
        const kind = file.types[annotation].kind;
        const isParenthesizedInAUnion = kind.kind === TypeNodeKindTag.Fn || kind.kind === TypeNodeKindTag.Cond;
        optionalParameterProperties.insert([index >>> 0, binding.key], [syntax.typeSpan(annotation)[0], isParenthesizedInAUnion]);
      }
      for (const modifier of fileInModifierList(file, fileInParamModifiers(file, i))) {
        const flag = modifierKindFlag(modifier.kind);
        let place: Place;
        if ((flag & (FLAGS_PUBLIC | FLAGS_PRIVATE | FLAGS_PROTECTED)) !== 0) place = Place.MemberStart;
        else if ((flag & FLAGS_READONLY) !== 0) place = Place.MemberName;
        else continue;
        sourceSlots.insert(
          [place, index >>> 0, binding.key],
          new Slot(place, binding.key, /* start */ modifier.pos, syntax.tokenEnd(modifier.pos)),
        );
      }
    }
    written.push(
      new Written(syntax, types, typedFilesMerged(typeRanges), declarations.moved(), /* edits */ new Vec<[u32, u32, Pinned<Buf>]>()),
    );
  }
  const bytess2 = texts.all();
  const paths = pinned(new Vec<Bytes>());
  paths.reserve(bytess2.length);
  for (const item of bytess2) paths.push(item[0]);
  const bytess3 = texts.all();
  const set = pinned(HashSet.default2<[Bytes, Bytes], typeof OfBytesAndBytes>(OfBytesAndBytes));
  for (const [, , moduleTypes] of bytess3) {
    if (moduleTypes === null) continue;
    for (const [, x] of moduleTypes.references.all()) {
      const bytes: [Bytes, Bytes] | null = x.kind === TargetKind.Declaration ? [x.path, x.name] : null;
      if (bytes === null) continue;
      set.insert(bytes);
    }
  }
  const linked = pinned(link(written.all(), paths.all(), sources.length, output, mappings2, bundle));
  const transfer = pinned(
    new Transfer(
      bufferJavascript,
      output,
      mappings2,
      /* modules */ subarray(written.room, 0, sources.length),
      linked,
      /* typeReferences */ set.moved(),
      new Insertions(new Vec<[u32, Order, usize, Pinned<Buf>]>()),
      /* droppedCasts */ 0,
      /* hoisted */ new Buf(),
      optionalParameterProperties.moved(),
    ),
  );
  transfer.copySlots(sourceSlots);
  transfer.annotateGeneratedCode();
  transfer.copyCasts();
  transfer.typeEnumAndNamespaceObjects();
  transfer.copyStatements();
  transfer.copyDirectives();
  transfer.loadWhatJavascriptLoads();
  transfer.copyMembers();
  return transfer.finish();
}

class Transfer implements Value {
  constructor(
    readonly javascript: Bytes,
    readonly output: Syntax,
    readonly mappings: Pinned<Mappings>,
    readonly modules: Lasting<(Pinned<Written> | null)[]>,
    readonly linked: Pinned<Linked>,
    readonly typeReferences: Inline<Pinned<HashSet<[Bytes, Bytes], typeof OfBytesAndBytes>>>,
    readonly insertions: Inline<Pinned<Insertions>>,
    public droppedCasts: usize,
    readonly hoisted: Inline<Pinned<Buf>>,
    readonly optionalParameterProperties: Inline<Pinned<HashMap<[u32, u32], [u32, boolean], typeof OfU32AndU323>>>,
  ) {}

  anchoredExpressions(this: Pinned<Transfer>): HashMap<[u32, u32], ExprId, typeof OfU32AndU323> {
    const { output, mappings } = this;
    const anchored = pinned(HashMap.default2<[u32, u32], ExprId, typeof OfU32AndU323>(OfU32AndU323));
    const file = output.file;
    const all = file.varDecls;
    const stmts = file.stmts;
    const vec: Pinned<Vec<[u32, ExprId]>> = new Vec<[u32, u32]>();
    for (const item of all) {
      if (!exprIdIsSome(item.init)) continue;
      const f = (declaration: VarDecl): [u32, ExprId] | null => {
        const firstIdentifier = output.firstIdentifier(declaration.pat);
        if (firstIdentifier === null) return null;
        return [firstIdentifier, declaration.init];
      };
      const exprId = f(item);
      if (exprId === null) continue;
      vec.push(exprId);
    }
    for (const stmt of stmts) {
      const kind = stmt.kind;
      let exprId: [u32, ExprId] | null;
      switch (kind.kind) {
        case StmtKindTag.Return: {
          const value = kind.value;
          if (exprIdIsSome(value)) {
            exprId = [stmt.start, value];
            break;
          }
          exprId = null;
          break;
        }
        case StmtKindTag.Throw: {
          const value = kind.value;
          if (exprIdIsSome(value)) {
            exprId = [stmt.start, value];
            break;
          }
          exprId = null;
          break;
        }
        case StmtKindTag.Expr: {
          const value = kind.value;
          if (exprIdIsSome(value)) {
            exprId = [stmt.start, value];
            break;
          }
          exprId = null;
          break;
        }
        default:
          exprId = null;
      }
      if (exprId === null) continue;
      vec.push(exprId);
    }
    const vecAll = vec.all();
    for (const [key, value] of vecAll) {
      const original = mappings.original(key);
      if (original !== null) {
        anchored.findOrInsert(original, value);
      }
    }
    return anchored.moved();
  }

  copySlots(this: Pinned<Transfer>, sourceSlots: Pinned<HashMap<[Place, u32, u32], Slot, typeof OfTypedFilesPlaceAndU32AndU32>>): void {
    const { output, mappings } = this;
    const written = this.modules;
    const linked = this.linked;
    const outputFile = output.file;
    const insertions = this.insertions;
    const all = outputFile.fns;
    const map = pinned(HashMap.default2<u32, usize, typeof OfU32>(OfU32));
    for (const item of all) {
      const k = Syntax.functionKey(item);
      map.insert(k, item.params.len);
    }
    for (const slot of output.slots().all()) {
      const original = mappings.original(slot.key);
      if (original === null) continue;
      const [source, key] = original;
      if (slot.place === Place.Binding) {
        const x = linked.emittedEnums.find([source, key]);
        if (x !== null) {
          const ambient = linked.emittedEnums.rows.values.room[x];
          const isVariable = outputFile.varDecls.some(x => outputFile.pats[x.pat].pos === slot.key);
          insertions.add(
            slot.start,
            { kind: OrderKind.Slot },
            isVariable ? concat(letters("!: typeof "), ambient.bytes()) : Buf.ofText(": any"),
          );
          continue;
        }
      }
      const module = written[source];
      if (!(module !== null && !module.isUnchecked())) continue;
      const k = slot.place;
      const x = sourceSlots.find([k, source, key]);
      if (x === null) {
        if (slot.place === Place.ReturnType && module.types !== null && module.types.functionsReturningUndefined.all().includes(key)) {
          insertions.add(slot.start, { kind: OrderKind.Slot }, Buf.ofText(": undefined"));
        }
        continue;
      }
      const found = sourceSlots.rows.values.room[x];
      const text = pinned(module.trimmedText(found.start, found.end));
      const isComputed = module.syntax.isInComputedKey(found.key);
      const place = slot.place;
      let order: Order;
      let text2: Pinned<Buf>;
      matched: {
        switch (place) {
          case Place.MemberType: {
            if (isComputed && startsWithText(text.bytes(), ":") && output.byte(output.afterTrivia(slot.start)) !== ch("=")) {
              order = { kind: OrderKind.Slot };
              text2 = concat(letters("!"), text.bytes());
              break matched;
            }
            if (this.optionalParameterProperties.has([source, key])) {
              const x = this.optionalParameterProperties.rows.values.room[this.optionalParameterProperties.find([source, key])!];
              const [annotation, isParenthesized] = x;
              let open: Bytes;
              let close: Bytes;
              if (isParenthesized) {
                open = letters(" (");
                close = letters(") | undefined");
              } else {
                open = letters(" ");
                close = letters(" | undefined");
              }
              const order2: Order = { kind: OrderKind.Slot };
              const buffer = pinned(module.trimmedText(found.start, annotation));
              order = order2;
              text2 = concat(buffer.bytes(), open, module.trimmedText(annotation, found.end).bytes(), close);
              break matched;
            }
            break;
          }
          case Place.Implements:
            order = { kind: OrderKind.Slot };
            text2 = concat(letters(" "), text.bytes());
            break matched;
          case Place.ClassKeyword:
          case Place.MemberName:
            order = { kind: OrderKind.MemberName };
            text2 = concat(text.bytes(), letters(" "));
            break matched;
          case Place.MemberStart:
            order = { kind: OrderKind.MemberStart };
            text2 = concat(text.bytes(), letters(" "));
            break matched;
          case Place.ThisParameter: {
            const text3 = trimAscii(stripSuffix(text.bytes(), ",") ?? text.bytes());
            const finish = map.lookUp(slot.key);
            const hasMore = finish !== undefined && finish > 0;
            order = { kind: OrderKind.Slot };
            text2 = concat(text3, hasMore ? letters(", ") : NOTHING);
            break matched;
          }
          case Place.TypeArguments:
            if (slot.key < slot.start && isText(output.word(slot.key), "new")) {
              order = { kind: OrderKind.Close, value: (((slot.start - slot.key) >>> 0) - 1) >>> 0 };
              text2 = text;
              break matched;
            }
            break;
        }
        order = { kind: OrderKind.Slot };
        text2 = text;
      }
      insertions.add(slot.start, order, text2);
    }
  }

  annotateGeneratedCode(this: Pinned<Transfer>): void {
    const { output, mappings } = this;
    const outputFile = output.file;
    const insertions = this.insertions;
    for (const function_ of outputFile.fns) {
      const open = output.openParenthesis(function_);
      if (!(open !== null && Syntax.hasJavascript(function_))) continue;
      let original = mappings.original(Syntax.functionKey(function_)) !== null;
      if (!original) {
        const from = function_.params.start;
        const end = (function_.params.start + function_.params.len) >>> 0;
        original = anyFrom(from, end, i => {
          const parameter = paramIdFrom(i);
          const firstIdentifier = output.firstIdentifier(outputFile.params[parameter].pat);
          return firstIdentifier !== null && mappings.original(firstIdentifier) !== null;
        });
      }
      if (original) continue;
      const kind = function_.kind;
      if (kind === FnKind.Decl || kind === FnKind.Expr) {
        insertions.add(
          (open + 1) >>> 0,
          { kind: OrderKind.Slot },
          function_.params.isEmpty() ? Buf.ofText("this: any") : Buf.ofText("this: any, "),
        );
      }
      const from = function_.params.start;
      const end = (function_.params.start + function_.params.len) >>> 0;
      const parameters = pinned(new Vec<Param>());
      parameters.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) parameters.push(outputFile.params[paramIdFrom(i)]);
      const params = parameters.all();
      const count = params.length;
      let found: usize | null = null;
      for (let item = count - 1; item >= 0; item--) {
        const parameter = params[item];
        if (!(
          (parameter.flags & FLAGS_REST) !== 0 ||
          exprIdIsSome(parameter.default_) ||
          outputFile.pats[parameter.pat].kind.kind === PatKindTag.Ident
        )) {
          found = item;
          break;
        }
      }
      const required = found !== null ? found + 1 : 0;
      const parametersParams = parameters.all();
      for (let place = 0; place < parametersParams.length; place++) {
        const parameter = parametersParams[place];
        const isOptional = place >= required && exprIdIsNone(parameter.default_);
        const annotation = (parameter.flags & FLAGS_REST) !== 0 ? letters(": any[]") : isOptional ? letters("?: any") : letters(": any");
        insertions.add(outputFile.pats[parameter.pat].end, { kind: OrderKind.Slot }, Buf.of(annotation));
      }
    }
    const unannotatable = pinned(HashSet.default2<u32, typeof OfU32>(OfU32));
    for (const statement of outputFile.stmts) {
      const kind = statement.kind;
      if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
        const left = kind.left;
        const stmtKind = left < outputFile.stmts.length ? outputFile.stmts[left].kind : null;
        if (stmtKind !== null && stmtKind.kind === StmtKindTag.Var) {
          const declarations = stmtKind.value;
          const from = declarations.start;
          const end = (declarations.start + declarations.len) >>> 0;
          for (let i = from; i < end; i++) {
            const value = varDeclIdFrom(i);
            unannotatable.insert(value);
          }
        }
      } else if (kind.kind === StmtKindTag.Try) {
        unannotatable.insert(kind.param);
      }
    }
    const varDecls = outputFile.varDecls;
    const count = varDecls.length;
    for (let i = 0; i < count; i++) {
      const declaration = varDecls[i];
      if (!exprIdIsNone(declaration.init)) continue;
      const pattern = outputFile.pats[declaration.pat];
      if (pattern.kind.kind === PatKindTag.Ident && mappings.original(pattern.pos) === null) {
        if (!unannotatable.has(i)) {
          insertions.add(pattern.end, { kind: OrderKind.Slot }, Buf.ofText(": any"));
        }
      }
    }
  }

  copyCasts(this: Pinned<Transfer>): void {
    const outputAnchored = pinned(this.anchoredExpressions());
    const { output, mappings } = this;
    const written = this.modules;
    const linked = this.linked;
    const outputFile = output.file;
    const insertions = this.insertions;
    const outputContext = output.context();
    const outputExpressions = pinned(
      HashMap.default2<[Shape, u32, u32], ExprId, typeof OfTypedFilesShapeAndU32AndU32>(OfTypedFilesShapeAndU32AndU32),
    );
    const end = outputFile.exprs.length;
    for (let index = 0; index < end; index++) {
      const [shape, key]: [Shape, u32] = output.shape(index);
      const all: Lasting<(u32 | null)[]> = [key, output.nameOfDottedIndex(index)];
      for (const item of all) {
        if (item === null) continue;
        const original = mappings.original(item);
        if (original === null) continue;
        const [source, key] = original;
        outputExpressions.findOrInsert([shape, source, key], index);
      }
    }
    const outputPlaces = pinned(
      HashMap.default2<[Place, u32, u32], u32, typeof OfTypedFilesPlaceAndU32AndU32>(OfTypedFilesPlaceAndU32AndU32),
    );
    for (const slot of output.slots().all()) {
      const place = slot.place;
      if (!(place === Place.Binding || place === Place.MemberType)) continue;
      const original = mappings.original(slot.key);
      if (original !== null) {
        const [source, key] = original;
        const default_ = slot.start;
        outputPlaces.findOrInsert([slot.place, source, key], default_);
      }
    }
    const props = outputFile.props;
    const set = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
    for (const value of props) {
      if (value.kind !== PropKind.Shorthand) continue;
      set.insert(value.value);
    }
    for (let index = 0; index < written.length; index++) {
      const module = written[index];
      if (!(module !== null && !module.isUnchecked())) continue;
      const syntax = module.syntax;
      const places = pinned(syntax.parentLinks());
      const stmts = syntax.file.stmts;
      const file = syntax.file;
      const varDecls = file.varDecls;
      const fileStmts = file.stmts;
      const map = pinned(HashMap.default2<ExprId, u32, typeof OfExprId>(OfExprId));
      const vec: Pinned<Vec<[ExprId, u32]>> = new Vec<[u32, u32]>();
      for (const varDecl of varDecls) {
        if (!exprIdIsSome(varDecl.init)) continue;
        const f = (declaration: VarDecl): [u32, ExprId] | null => {
          const firstIdentifier = syntax.firstIdentifier(declaration.pat);
          if (firstIdentifier === null) return null;
          return [firstIdentifier, declaration.init];
        };
        const exprId = f(varDecl);
        if (exprId === null) continue;
        vec.push([exprId[1], exprId[0]]);
      }
      for (const fileStmt of fileStmts) {
        const kind = fileStmt.kind;
        let exprId: [u32, ExprId] | null;
        switch (kind.kind) {
          case StmtKindTag.Return: {
            const value = kind.value;
            if (exprIdIsSome(value)) {
              exprId = [fileStmt.start, value];
              break;
            }
            exprId = null;
            break;
          }
          case StmtKindTag.Throw: {
            const value = kind.value;
            if (exprIdIsSome(value)) {
              exprId = [fileStmt.start, value];
              break;
            }
            exprId = null;
            break;
          }
          case StmtKindTag.Expr: {
            const value = kind.value;
            if (exprIdIsSome(value)) {
              exprId = [fileStmt.start, value];
              break;
            }
            exprId = null;
            break;
          }
          default:
            exprId = null;
        }
        if (exprId === null) continue;
        vec.push([exprId[1], exprId[0]]);
      }
      for (const stmt of stmts) {
        const f = (statement: Stmt): [ExprId, u32] | null => {
          const kind = statement.kind;
          if (kind.kind === StmtKindTag.ExportDefault) {
            const value = kind.value;
            const at = fileInSkipTypeAssertions(syntax.file, value);
            if (at >= syntax.file.exprs.length) return null;
            return [value, syntax.file.exprs[at].pos];
          }
          return null;
        };
        const exprId = f(stmt);
        if (exprId === null) continue;
        vec.push(exprId);
      }
      const all = vec.all();
      for (const [k, v] of all) map.insert(k, v);
      const syntaxFile = syntax.file;
      const syntaxFileVarDecls = syntaxFile.varDecls;
      const params = syntaxFile.params;
      const members = syntaxFile.members;
      const map2 = pinned(HashMap.default2<ExprId, [Place, u32], typeof OfExprId>(OfExprId));
      for (const syntaxFileVarDecl of syntaxFileVarDecls) {
        if (!(syntaxFileVarDecl.kind !== VarKind.Const && typeNodeIdIsNone(syntaxFileVarDecl.ty))) continue;
        const f = ([initializer, place, key]: [ExprId, Place, u32 | null]): [ExprId, [Place, u32]] | null => {
          const exprId = exprIdSome(initializer);
          if (exprId === null) return null;
          if (key === null) return null;
          return [exprId, [place, key]];
        };
        const exprId = f([syntaxFileVarDecl.init, Place.Binding, syntax.firstIdentifier(syntaxFileVarDecl.pat)]);
        if (exprId === null) continue;
        const [k, v] = exprId;
        map2.insert(k, v);
      }
      for (const param of params) {
        if (!typeNodeIdIsNone(param.ty)) continue;
        const f = ([initializer, place, key]: [ExprId, Place, u32 | null]): [ExprId, [Place, u32]] | null => {
          const exprId = exprIdSome(initializer);
          if (exprId === null) return null;
          if (key === null) return null;
          return [exprId, [place, key]];
        };
        const exprId = f([param.default_, Place.Binding, syntax.firstIdentifier(param.pat)]);
        if (exprId === null) continue;
        const [k, v] = exprId;
        map2.insert(k, v);
      }
      for (const member of members) {
        if (!(member.kind === MemberKind.Property && typeNodeIdIsNone(member.ty) && (member.flags & FLAGS_READONLY) === 0)) continue;
        const f = ([initializer, place, key]: [ExprId, Place, u32 | null]): [ExprId, [Place, u32]] | null => {
          const exprId = exprIdSome(initializer);
          if (exprId === null) return null;
          if (key === null) return null;
          return [exprId, [place, key]];
        };
        const exprId = f([member.init, Place.MemberType, syntax.memberKey(member)]);
        if (exprId === null) continue;
        const [k, v] = exprId;
        map2.insert(k, v);
      }
      const chains = pinned(syntax.castChains());
      const castChains = chains.all();
      const set2 = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
      for (const castChain of castChains) set2.insert(castChain.operand);
      const end = syntax.file.exprs.length;
      for (let exprId = 0; exprId < end; exprId++) {
        if (set2.has(exprId)) continue;
        const f = (expr: ExprId): Pinned<Buf> | null => {
          const kind = syntax.file.exprs[expr].kind;
          if (kind.kind !== ExprKindTag.Dot) return null;
          const obj = kind.obj;
          const namePos = fileInNamePos(syntax.file, expr);
          if (obj >= syntax.file.exprs.length) return null;
          const k = index >>> 0;
          const syntaxK = syntax.file.exprs[obj].pos;
          const name = linked.enumNames.lookUp([k, syntaxK]);
          if (name === undefined) return null;
          return concat(letters(" as "), name.bytes(), letters("."), syntax.word(namePos));
        };
        if (f(exprId) === null) continue;
        chains.push(new CastChain(exprId, exprId, new Vec<u32>()));
      }
      for (const chain of chains.all()) {
        if (isCovered(module.typeRanges.all(), syntax.file.exprs[chain.operand].pos, syntax.file.exprs[chain.operand].end)) continue;
        const sourcePosition = syntax.file.exprs[chain.operand].pos;
        const expr = chain.operand;
        const [shape, key]: [Shape, u32] = syntax.shape(expr);
        const all: Lasting<(u32 | null)[]> = [key, syntax.nameOfDottedIndex(expr)];
        let found: u32 | null = null;
        for (const item of all) {
          if (item === null) continue;
          const k = index >>> 0;
          const x = outputExpressions.lookUp([shape, k, item]);
          if (x !== undefined) {
            found = x;
            break;
          }
        }
        const result = found;
        let found2: ExprId | null;
        if (result !== null) {
          found2 = result;
        } else {
          const f = (chain2: CastChain): ExprId | null => {
            const way = pinned(new Vec<[u32, usize]>());
            let at: ExprId = chain2.outermost;
            let exprId: ExprId;
            for (;;) {
              const finish = map.find(at);
              let exprId2: ExprId | null;
              if (finish !== null) {
                const k = index >>> 0;
                const mapK = map.rows.values.room[finish];
                exprId2 = outputAnchored.get([k, mapK]);
              } else {
                exprId2 = null;
              }
              if (exprId2 !== null) {
                exprId = exprId2;
                break;
              }
              const placesPlace = places.room[at];
              if (placesPlace === null) return null;
              const [parent, place] = placesPlace;
              at = parent;
              if (fileInTypeAssertionOperand(syntax.file, parent) !== null) continue;
              way.push([parent, place]);
              const [shape, key]: [Shape, u32] = syntax.shape(parent);
              const all: Lasting<(u32 | null)[]> = [key, syntax.nameOfDottedIndex(parent)];
              let found: u32 | null = null;
              for (const item of all) {
                if (item === null) continue;
                const k = index >>> 0;
                const x = outputExpressions.lookUp([shape, k, item]);
                if (x !== undefined) {
                  found = x;
                  break;
                }
              }
              if (found !== null) {
                exprId = found;
                break;
              }
            }
            let exprId2: ExprId = exprId;
            const all = way.all();
            for (let i = all.length - 1; i >= 0; i--) {
              const [parent, place] = all[i];
              const children = pinned(output.children(exprId2));
              if (
                syntax.file.exprs[parent].kind.kind !== outputFile.exprs[exprId2].kind.kind ||
                children.length !== pinned(syntax.children(parent)).length
              )
                return null;
              exprId2 = children.room[place];
            }
            return exprId2;
          };
          found2 = f(chain);
        }
        let exprId: ExprId | null;
        if (found2 !== null) {
          exprId = found2;
        } else {
          const shapes: Lasting<Shape[]> = [Shape.Leaf, Shape.Prefix];
          let found: u32 | null = null;
          for (const shape of shapes) {
            const k = index >>> 0;
            const x = outputExpressions.find([shape, k, sourcePosition]);
            let exprId: ExprId | null;
            if (x !== null) {
              const expr = outputExpressions.rows.values.room[x];
              const kind = outputFile.exprs[expr].kind;
              let holds: boolean;
              switch (kind.kind) {
                case ExprKindTag.Number:
                case ExprKindTag.String:
                case ExprKindTag.True:
                case ExprKindTag.False:
                case ExprKindTag.Null:
                case ExprKindTag.BigInt:
                  holds = true;
                  break;
                case ExprKindTag.Unary:
                  if (kind.op === UnOp.Minus) {
                    const operand = kind.operand;
                    const outputFileKind = outputFile.exprs[operand].kind;
                    if (outputFileKind.kind === ExprKindTag.Number || outputFileKind.kind === ExprKindTag.BigInt) holds = true;
                    else holds = false;
                    break;
                  }
                  holds = false;
                  break;
                default:
                  holds = false;
              }
              exprId = holds ? outputExpressions.rows.values.room[x] : null;
            } else {
              exprId = null;
            }
            if (exprId !== null) {
              found = exprId;
              break;
            }
          }
          exprId = found;
        }
        if (exprId === null) continue;
        const operand = exprId;
        const f = (expr: ExprId): Pinned<Buf> | null => {
          const kind = syntax.file.exprs[expr].kind;
          if (kind.kind !== ExprKindTag.Dot) return null;
          const obj = kind.obj;
          const namePos = fileInNamePos(syntax.file, expr);
          if (obj >= syntax.file.exprs.length) return null;
          const k = index >>> 0;
          const syntaxK = syntax.file.exprs[obj].pos;
          const name = linked.enumNames.lookUp([k, syntaxK]);
          if (name === undefined) return null;
          return concat(letters(" as "), name.bytes(), letters("."), syntax.word(namePos));
        };
        const buf = f(chain.operand);
        let member: Pinned<Buf> | null;
        if (buf !== null) {
          const kind = outputFile.exprs[operand].kind;
          let holds: boolean;
          switch (kind.kind) {
            case ExprKindTag.Number:
            case ExprKindTag.String:
            case ExprKindTag.True:
            case ExprKindTag.False:
            case ExprKindTag.Null:
            case ExprKindTag.BigInt:
              holds = true;
              break;
            case ExprKindTag.Unary:
              if (kind.op === UnOp.Minus) {
                const operand = kind.operand;
                const outputFileKind = outputFile.exprs[operand].kind;
                if (outputFileKind.kind === ExprKindTag.Number || outputFileKind.kind === ExprKindTag.BigInt) holds = true;
                else holds = false;
                break;
              }
              holds = false;
              break;
            default:
              holds = false;
          }
          member = holds ? buf : null;
        } else {
          member = null;
        }
        if (member === null && chain.casts.length === 0) continue;
        const own = output.parentheses(operand);
        if (own.length > 1 || (own.length === 1) !== output.needsParentheses(outputContext, operand, operand)) {
          this.droppedCasts++;
          continue;
        }
        const [start, end]: [u32, u32] = output.outerSpan(operand);
        let level: Level = own.length === 0 ? output.level(operand) : Level.Member;
        const suffix = pinned(new Buf());
        let opens: usize = 0;
        if (member !== null) {
          suffix.add(member.bytes());
          level = Level.Compare;
          const value = map2.lookUp(chain.outermost);
          let declared: u32 | null;
          if (value !== undefined) {
            const k = value[0];
            const k2 = index >>> 0;
            const k3 = value[1];
            declared = outputPlaces.get([k, k2, k3]);
          } else {
            declared = null;
          }
          const k = index >>> 0;
          const x = linked.enumNames.find([k, sourcePosition]);
          if (declared !== null && x !== null) {
            const name = linked.enumNames.rows.values.room[x];
            insertions.add(declared, { kind: OrderKind.Slot }, concat(letters(": "), name.bytes()));
          }
        }
        for (const cast of chain.casts.all()) {
          if (levelLt(level, syntax.levelRequiredByCast(cast))) {
            opens++;
            suffix.push(ch(")"));
          }
          const kind = syntax.file.exprs[cast].kind;
          switch (kind.kind) {
            case ExprKindTag.As: {
              const [start, end]: [u32, u32] = syntax.typeSpan(kind.ty);
              suffix.add(concat(letters(" as "), module.text(start, end).bytes()).bytes());
              break;
            }
            case ExprKindTag.Satisfies: {
              const [start, end]: [u32, u32] = syntax.typeSpan(kind.ty);
              suffix.add(concat(letters(" satisfies "), module.text(start, end).bytes()).bytes());
              break;
            }
            case ExprKindTag.AsConst:
              if (outputFile.exprs[operand].kind.kind === ExprKindTag.Unary) {
                const kind = syntax.file.exprs[chain.operand].kind;
                if (kind.kind === ExprKindTag.True || kind.kind === ExprKindTag.False) {
                  const literal = syntax.word(syntax.file.exprs[chain.operand].pos);
                  suffix.add(concat(letters(" as "), literal).bytes());
                  break;
                }
              }
              suffix.addText(" as const");
              break;
            case ExprKindTag.NonNull:
              suffix.push(ch("!"));
              break;
            case ExprKindTag.Instantiation: {
              const typeArgs = kind.typeArgs;
              const typeArgumentsSpan = syntax.typeArgumentsSpan(fileInListAt(syntax.file, typeArgs));
              if (typeArgumentsSpan !== null) {
                const [start, end] = typeArgumentsSpan;
                suffix.add(module.text(start, end).bytes());
              }
              break;
            }
          }
          level = syntax.level(cast);
        }
        const isLoose = level === Level.Compare && (outputContext.isBeforeOperator.room[operand] || output.nextTokenExtendsType(end));
        if (levelLt(level, outputContext.required.room[operand]) || isLoose) {
          opens++;
          suffix.push(ch(")"));
        }
        if (set.has(operand)) {
          if (opens > 0) {
            this.droppedCasts++;
            continue;
          }
          insertions.add(start, { kind: OrderKind.MemberName }, concat(output.word(start), letters(": ")));
        }
        insertions.add(start, { kind: OrderKind.Open, value: 0xffffffff - ((end - start) >>> 0) }, Buf.filled(opens, ch("(")));
        insertions.add(end, { kind: OrderKind.Close, value: (end - start) >>> 0 }, suffix);
      }
    }
  }

  loadWhatJavascriptLoads(this: Pinned<Transfer>): void {
    const { javascript, output } = this;
    const file = this.output.file;
    const nested = pinned(output.nestedNames());
    const all = output.file.exprs;
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const value of all) {
      if (value.kind.kind !== ExprKindTag.Ident) continue;
      const word = output.word(value.pos);
      if (nested.has(word)) continue;
      set.insert(word);
    }
    for (const import_ of file.imports) {
      if (!(!import_.typeOnly && !import_.isDeferred)) continue;
      const from = import_.named.start;
      const end = (import_.named.start + import_.named.len) >>> 0;
      const default_ = atomIsSome(import_.default_) ? import_.defaultPos : null;
      const namespace = atomIsSome(import_.namespace) ? import_.namespacePos : null;
      const isBare = !import_.hasNamedImports && default_ === null && namespace === null;
      const all: Lasting<u32[]> = default_ !== null ? [default_] : [];
      const all2: Lasting<u32[]> = namespace !== null ? [namespace] : [];
      if (isBare) continue;
      let found: boolean = false;
      outer2: {
        for (let i = from; i < end; i++) {
          const value = output.word(file.importSpecs[importSpecIdFrom(i)].pos);
          if (set.has(value)) {
            found = true;
            break outer2;
          }
        }
        for (const item of all) {
          const value = output.word(item);
          if (set.has(value)) {
            found = true;
            break outer2;
          }
        }
        for (const item of all2) {
          const value = output.word(item);
          if (set.has(value)) {
            found = true;
            break outer2;
          }
        }
      }
      if (found) continue;
      const fromAfterTrivia = output.afterTrivia(import_.clauseEnd);
      const specifier = output.afterTrivia(output.tokenEnd(fromAfterTrivia));
      const statement = file.stmts[import_.stmt];
      const loaded = cut(javascript, specifier, statement.loc.end);
      const end2: Bytes = endsWithText(loaded, ";") ? letters(" ") : letters("; ");
      this.insertions.add(statement.start, { kind: OrderKind.MemberStart }, concat(letters("import "), loaded, end2));
    }
  }

  typeEnumAndNamespaceObjects(this: Pinned<Transfer>): void {
    const { output, mappings, linked } = this;
    const outputFile = output.file;
    const insertions = this.insertions;
    for (const expr of outputFile.exprs) {
      const kind = expr.kind;
      if (kind.kind !== ExprKindTag.Assign) continue;
      const { target, value } = kind;
      const original = mappings.original(outputFile.exprs[target].pos);
      let isEnumObject: boolean;
      if (original !== null) {
        isEnumObject = linked.emittedEnums.has(original);
      } else {
        isEnumObject = false;
      }
      if (isEnumObject) {
        const kind = outputFile.exprs[value].kind;
        if (kind.kind === ExprKindTag.Object && kind.value.isEmpty()) {
          insertions.add(outputFile.exprs[value].end, { kind: OrderKind.Slot }, Buf.ofText(" as any"));
        }
      }
    }
    const exprs = outputFile.exprs;
    for (let id = 0; id < exprs.length; id++) {
      const expr = exprs[id];
      const kind = expr.kind;
      if (kind.kind !== ExprKindTag.Dot) continue;
      const obj = kind.obj;
      const namePos = fileInNamePos(outputFile, id >>> 0);
      const isRequireOfBun = outputFile.exprs[obj].kind.kind === ExprKindTag.ImportMeta && isText(output.word(namePos), "require");
      const outputFileKind = outputFile.exprs[obj].kind;
      const isRequireApplied =
        outputFileKind.kind === ExprKindTag.Ident &&
        isText(output.word(outputFile.exprs[obj].pos), "require") &&
        isText(output.word(namePos), "apply");
      if ((isRequireOfBun || isRequireApplied) && output.parentheses(obj).length === 0) {
        insertions.add(outputFile.exprs[obj].pos, { kind: OrderKind.Open, value: 0 }, Buf.ofText("("));
        insertions.add(outputFile.exprs[obj].end, { kind: OrderKind.Close, value: 0 }, Buf.ofText(" as any)"));
      }
    }
    for (const item of output.namespaceObjects().all()) {
      insertions.add(outputFile.pats[item.variable.pat].end, { kind: OrderKind.Slot }, Buf.ofText(": any"));
    }
  }

  copyStatements(this: Pinned<Transfer>): void {
    const { javascript, output, mappings } = this;
    const written = this.modules;
    const linked = this.linked;
    const outputFile = output.file;
    const insertions = this.insertions;
    const ambientValues = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    const all = output.file.exprs;
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const value of all) {
      if (value.kind.kind !== ExprKindTag.Ident) continue;
      const word = output.word(value.pos);
      set.insert(word);
    }
    const outputStatements = pinned(HashMap.default2<[u32, u32], u32, typeof OfU32AndU323>(OfU32AndU323));
    const stmts = outputFile.stmts;
    for (let id = 0; id < stmts.length; id++) {
      const statement = stmts[id];
      const all: Lasting<u32[]> = [statement.start, output.afterModifiers(id >>> 0)];
      for (const key of all) {
        const original = mappings.original(key);
        if (original !== null) {
          const default_ = statement.start;
          outputStatements.findOrInsert(original, default_);
        }
      }
    }
    const range = outputFile.body.range();
    const ids = outputFile.ids;
    const [from, to] = range;
    const topLevel = pinned(new Vec<u32>());
    topLevel.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) topLevel.push(outputFile.stmts[stmtIdFrom(ids[i])].start);
    for (let index = 0; index < written.length; index++) {
      const module = written[index];
      if (module === null) continue;
      const syntax = module.syntax;
      const file = module.syntax.file;
      const statementLists = syntax.statementLists().all();
      for (let depth = 0; depth < statementLists.length; depth++) {
        const range = statementLists[depth].range();
        const ids = file.ids;
        const [rangeFrom, to] = range;
        const statements = pinned(new Vec<u32>());
        statements.reserve(Math.max(to - rangeFrom, 0));
        for (let i = rangeFrom; i < to; i++) statements.push(stmtIdFrom(ids[i]));
        const all = statements.all();
        for (let place = 0; place < all.length; place++) {
          const id = all[place];
          const statement = file.stmts[id];
          const kind = statement.kind;
          let text: Pinned<Buf>;
          matched: {
            switch (kind.kind) {
              case StmtKindTag.Import:
              case StmtKindTag.ExportNamed:
              case StmtKindTag.ExportStar:
                continue;
              case StmtKindTag.Enum: {
                const enumStatement = kind.value;
                if (linked.ambientEnums.has([index, id])) {
                  const list = file.enums;
                  const k = index >>> 0;
                  const k2 = (list !== null ? list.all() : [])[enumStatement].namePos;
                  const isEmitted = linked.emittedEnums.has([k, k2]);
                  const droppedModifiers = isEmitted ? FLAGS_EXPORT | FLAGS_DEFAULT | FLAGS_CONST : FLAGS_EXPORT | FLAGS_DEFAULT;
                  text = concat(letters("declare "), module.statementText(id, droppedModifiers).bytes());
                  break matched;
                }
                break;
              }
              case StmtKindTag.Var: {
                const declarations = kind.value;
                if (depth === 0 && syntax.isTypeOnlyStatement(id)) {
                  const names = pinned(new Vec<u32>());
                  const fromStart = declarations.start;
                  const end = (declarations.start + declarations.len) >>> 0;
                  for (let i = fromStart; i < end; i++) {
                    const declaration = varDeclIdFrom(i);
                    syntax.identifiers(file.varDecls[declaration].pat, names);
                  }
                  let isNew: boolean = false;
                  for (const name of names.all()) {
                    const syntaxName = syntax.word(name);
                    let setIsSame: boolean = set.has(syntaxName);
                    if (!setIsSame) {
                      const types = module.types;
                      let holds: boolean;
                      if (types !== null) {
                        holds = this.typeReferences.has([types.path, syntaxName]);
                      } else {
                        holds = true;
                      }
                      setIsSame = holds;
                    }
                    const more = setIsSame && ambientValues.insert(syntaxName);
                    isNew ||= more;
                  }
                  if (!isNew) continue;
                  text = module.statementText(id, FLAGS_EXPORT | FLAGS_DEFAULT);
                  break matched;
                }
                break;
              }
              case StmtKindTag.Fn: {
                if (linked.ambientSignatures.has([index, id])) {
                  continue;
                }
                break;
              }
            }
            if (linked.replacedStatements.has([index, id])) {
              continue;
            }
            switch (kind.kind) {
              case StmtKindTag.Module:
                if (depth === 0 && module.mergedAugmentationText(statement) !== null) {
                  text = module.mergedAugmentationText(statement) ?? pinned(new Buf());
                  break matched;
                }
                if (depth > 0) continue;
                if (!syntax.isTypeOnlyStatement(id)) {
                  const types = module.typesOfNamespace(id, FLAGS_EXPORT);
                  if (types !== null) text = types;
                  else continue;
                  break matched;
                }
                break;
            }
            if (syntax.isTypeOnlyStatement(id)) {
              text = module.statementText(id, FLAGS_EXPORT | FLAGS_DEFAULT);
              break matched;
            }
            continue;
          }
          const list = file.commentDirectives;
          const commentDirectives: Lasting<CommentDirective[]> = list !== null ? list.all() : [];
          const isIgnored = commentDirectives.some(x => syntax.afterTrivia(x.end) === statement.start);
          const text2 = isIgnored ? pinned(concat(letters("// @ts-ignore\n"), text.bytes())) : text;
          let found: u32 | null = null;
          for (let i = place; i < statements.length; i++) {
            const nextId = statements.room[i];
            const next = file.stmts[nextId];
            const kind = next.kind;
            let firstName: u32 | null;
            if (kind.kind === StmtKindTag.Var) {
              const declarations = kind.value;
              const end = (declarations.start + declarations.len) >>> 0;
              const fromStart = declarations.start;
              const end2 = (declarations.start + declarations.len) >>> 0;
              firstName = fromStart < end2 ? file.pats[file.varDecls[varDeclIdFrom(fromStart)].pat].pos : null;
            } else {
              firstName = null;
            }
            const all: Lasting<(u32 | null)[]> = [next.start, syntax.afterModifiers(nextId), firstName];
            let result: u32 | null = null;
            for (const item of all) {
              if (item === null) continue;
              const k = index >>> 0;
              const x = outputStatements.lookUp([k, item]);
              if (x !== undefined) {
                result = x;
                break;
              }
            }
            if (result !== null) {
              found = result;
              break;
            }
          }
          const next2 = found;
          const next =
            next2 !== null
              ? depth === 0
                ? topLevel.room[Math.max(partitionPoint(topLevel.room, 0, topLevel.length, given => given <= next2) - 1, 0)]
                : next2
              : null;
          const statementKind = statement.kind;
          const x = statementKind.kind === StmtKindTag.Fn && file.fns[statementKind.value].body.kind === FnBodyKind.None;
          const isSignature = x && (fileInModifiersToFlags(file, fileInStmtModifiers(file, id)) & FLAGS_AMBIENT) >>> 0 !== FLAGS_AMBIENT;
          if (next !== null && isSignature) insertions.addLineInOrder(javascript, next, { kind: OrderKind.Signature }, text2.bytes());
          else if (next !== null) insertions.addLineBefore(javascript, next, text2.bytes());
          else if (next === null && depth === 0) this.hoisted.add(concat(text2.bytes(), letters("\n")).bytes());
        }
      }
    }
  }

  copyDirectives(this: Pinned<Transfer>): void {
    const { javascript, mappings } = this;
    const written = this.modules;
    const insertions = this.insertions;
    const all = mappings.entries.all();
    const byOriginal = pinned(new Vec<[u32, u32, u32]>());
    byOriginal.reserve(all.length);
    for (const item of all) byOriginal.push([item[1], item[2], item[0]]);
    sortPart(byOriginal.room, 0, byOriginal.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      const x6 = x[2];
      const x7 = y[2];
      return orderOf(x2, x3) || orderOf(x4, x5) || orderOf(x6, x7);
    });
    const ignored = pinned(new Vec<usize>());
    const exprs = this.output.file.exprs;
    const templates = pinned(new Vec<[usize, usize]>());
    for (const expr of exprs) {
      const at = expr.pos;
      if (!(at < javascript.length && javascript[at] === ch("`"))) continue;
      templates.push([expr.pos, expr.end]);
    }
    for (let index = 0; index < written.length; index++) {
      const module = written[index];
      if (module === null) continue;
      const list = module.syntax.file.commentDirectives;
      const commentDirectives: Lasting<CommentDirective[]> = list !== null ? list.all() : [];
      for (const directive of commentDirectives) {
        if (!!isInside(module.typeRanges.all(), directive.start)) continue;
        const next = module.syntax.afterTrivia(directive.end);
        if (isInside(module.declarations.all(), next)) continue;
        const from: usize = partitionPoint(byOriginal.room, 0, byOriginal.length, (entry: [u32, u32, u32]): boolean => {
          const x = entry[0];
          const x2 = index >>> 0;
          const entryX = entry[1];
          return (orderOf(x, x2) || orderOf(entryX, next)) < 0;
        });
        const text = module.syntax.text;
        const indexOfCharUsize2: usize | null = indexOfCharUsize(cut(text, next), 10);
        const endOfLine = (indexOfCharUsize2 !== null ? next + indexOfCharUsize2 : text.length) >>> 0;
        const all: Lasting<[u32, u32, u32][]> =
          from < byOriginal.length && byOriginal.room[from][0] === index >>> 0 ? [byOriginal.room[from]] : [];
        until: {
          for (let i = from; i < byOriginal.length; i++) {
            const entry = byOriginal.room[i];
            if (!(entry[0] === index >>> 0 && entry[1] < endOfLine)) break until;
            const at = entry[2];
            if (!!(at < javascript.length && isAsciiBlank(javascript[at]))) continue;
            ignored.push(lineStart(javascript, entry[2]));
          }
        }
        for (const item of all) {
          ignored.push(lineStart(javascript, item[2]));
        }
      }
      const stmts: Lasting<Stmt[]> = module.syntax.file.stmts;
      const set = pinned(HashSet.default2<u32, typeof OfU32>(OfU32));
      for (const value of stmts) {
        const kind = value.kind;
        if (!(kind.kind === StmtKindTag.Return && exprIdIsSome(kind.value))) continue;
        set.insert(value.start);
      }
      for (const stmt of this.output.file.stmts) {
        const kind = stmt.kind;
        if (!(kind.kind === StmtKindTag.Return && exprIdIsNone(kind.value))) continue;
        const original: [u32, u32] | null = mappings.original(stmt.start);
        if (original === null) continue;
        if (original[0] !== index >>> 0) continue;
        const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
        state.writeU32(original[1]);
        if (set.places.find(state.finish(), (i: usize): boolean => set.all.room[i] === original[1]) === null) continue;
        ignored.push(lineStart(javascript, stmt.start));
      }
    }
    for (const entry of mappings.entries.all()) {
      const source = entry[1];
      if (!(source < written.length)) continue;
      const item: Pinned<Written> | null = written[source];
      if (!(item === null || item.isUnchecked())) continue;
      ignored.push(lineStart(javascript, entry[0]));
    }
    const outputFile = this.output.file;
    const range: [usize, usize] = outputFile.body.range();
    const ids: Lasting<u32[]> = outputFile.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = outputFile.stmts[stmtIdFrom(ids[i])];
      if (statement.kind.kind !== StmtKindTag.Fn) continue;
      const start = statement.start;
      const end = statement.loc.end;
      const at = partitionPoint(mappings.entries.room, 0, mappings.entries.length, (entry: [u32, u32, u32]): boolean => entry[0] < start);
      const firstInside: [u32, u32, u32] | null = at < mappings.entries.length ? mappings.entries.room[at] : null;
      if (firstInside !== null && firstInside[0] < end) continue;
      let line: usize = lineStart(javascript, start);
      while (line < end) {
        ignored.push(line);
        const index: usize | null = indexOfCharUsize(cut(javascript, line), 10);
        line = index !== null ? line + index + 1 : javascript.length;
      }
    }
    sortPart(ignored.room, 0, ignored.length, (x, y) => orderOf(x, y));
    ignored.dedup((x, y) => x === y);
    for (const line of ignored.all()) {
      let count = 0;
      for (let i = line; i < javascript.length; i++) {
        const byte = javascript[i];
        if (!(byte === 32 || byte === 9)) break;
        count++;
      }
      const all: Lasting<[usize, usize][]> = templates.all();
      let best: [usize, usize] | null = null;
      let top: [usize, usize] | null = null;
      for (const item of all) {
        if (!(item[0] < line && line < item[1])) continue;
        let holds: boolean;
        if (top === null) {
          holds = true;
        } else {
          const x = item[0];
          const topX = top[0];
          const x2 = item[1];
          const x3 = top[1];
          holds = (orderOf(x, topX) || orderOf(x2, x3)) < 0;
        }
        if (holds) {
          best = item;
          top = item;
        }
      }
      if (best === null) {
        insertions.addLineInOrder(javascript, (line + count) >>> 0, { kind: OrderKind.Directive }, letters("// @ts-ignore"));
        const index: usize | null = indexOfCharUsize(cut(javascript, line), 10);
        const end = index !== null ? line + index : javascript.length;
        insertions.ignoreAfterLineBreaks((line + count) >>> 0, end >>> 0);
      } else if (best !== null) {
        const start = best[0];
        if (lineStart(javascript, line - 1) <= start) {
          insertions.add(start >>> 0, { kind: OrderKind.Directive }, Buf.ofText("/* @ts-ignore */"));
        }
      }
    }
  }

  copyMembers(this: Pinned<Transfer>): void {
    const { javascript, output, mappings } = this;
    const written = this.modules;
    const outputFile = output.file;
    const insertions = this.insertions;
    const outputMembers = pinned(HashMap.default2<[u32, u32], u32, typeof OfU32AndU323>(OfU32AndU323));
    const outputClasses = pinned(HashMap.default2<[u32, u32], u32, typeof OfU32AndU323>(OfU32AndU323));
    const classEnds = pinned(HashMap.default2<u32, u32, typeof OfU32>(OfU32));
    for (const statement of outputFile.stmts) {
      const kind = statement.kind;
      if (kind.kind === StmtKindTag.Class) {
        const class_ = kind.value;
        classEnds.insert(class_, statement.loc.end);
      }
    }
    for (const expr of outputFile.exprs) {
      const kind = expr.kind;
      if (kind.kind === ExprKindTag.Class) {
        const class_ = kind.value;
        classEnds.insert(class_, expr.end);
      }
    }
    for (let index = 0; index < outputFile.classes.length; index++) {
      const class_ = outputFile.classes[index];
      const original = mappings.original(output.classBodyPos(class_));
      const finish = classEnds.find(index >>> 0);
      if (original !== null && finish !== null) {
        const end = classEnds.rows.values.room[finish];
        outputClasses.insert(original, (end - 1) >>> 0);
      }
      const from = class_.members.start;
      const end = (class_.members.start + class_.members.len) >>> 0;
      for (let i = from; i < end; i++) {
        const member = outputFile.members[memberIdFrom(i)];
        const key = output.memberKey(member);
        let x: u32 | null;
        if (key >= 1) {
          const before = key - 1;
          x = before < javascript.length && javascript[before] === ch(" ") ? key - 1 : null;
        } else {
          x = null;
        }
        const spaceBefore = x;
        const original = mappings.original(key);
        let x2: [u32, u32] | null;
        if (original !== null) {
          x2 = original;
        } else {
          const f = (): [u32, u32] | null => {
            if (spaceBefore === null) return null;
            return mappings.original(spaceBefore);
          };
          x2 = f();
        }
        if (x2 !== null) {
          const default_ = member.start;
          outputMembers.findOrInsert(x2, default_);
        }
      }
    }
    for (let index = 0; index < written.length; index++) {
      const module = written[index];
      if (module === null) continue;
      const syntax = module.syntax;
      const file = module.syntax.file;
      for (const classe of file.classes) {
        const k = index >>> 0;
        const syntaxK = syntax.classBodyPos(classe);
        const x = outputClasses.find([k, syntaxK]);
        if (x === null) continue;
        const close = outputClasses.rows.values.room[x];
        const from = classe.members.start;
        const end = (classe.members.start + classe.members.len) >>> 0;
        const members = pinned(new Vec<Member>());
        members.reserve(Math.max(end - from, 0));
        for (let i = from; i < end; i++) {
          members.push(file.members[memberIdFrom(i)]);
        }
        const add = (place: usize, text: Bytes): void => {
          let next: u32 | null = null;
          for (let i = place; i < members.length; i++) {
            const k = index >>> 0;
            const syntaxK = syntax.memberKey(members.room[i]);
            const x = outputMembers.lookUp([k, syntaxK]);
            if (x !== undefined) {
              next = x;
              break;
            }
          }
          const before = cut(javascript, lineStart(javascript, close), close);
          const isTerminated =
            isBlank(before) || (before.length > 0 && (before[before.length - 1] === 123 || before[before.length - 1] === 59));
          if (next !== null) {
            insertions.addLineBefore(javascript, next, text);
            return;
          }
          if (next === null && isTerminated) {
            insertions.addLineBefore(javascript, close, text);
            return;
          }
          insertions.addLineBefore(javascript, close, concat(letters(";"), text).bytes());
        };
        const members2 = members.all();
        for (let place = 0; place < members2.length; place++) {
          const member = members2[place];
          if (syntax.isTypeOnlyMember(member)) {
            add(place, module.text(member.start, member.loc.end).bytes());
          } else {
            let holds = member.kind === MemberKind.Property;
            if (holds) {
              const k = index >>> 0;
              const syntaxK = syntax.memberKey(member);
              holds = !outputMembers.has([k, syntaxK]);
            }
            if (holds && typeNodeIdIsSome(member.ty))
              add(
                place,
                concat(letters("declare "), module.text(member.start, syntax.typeSpan(member.ty)[1]).bytes(), letters(";")).bytes(),
              );
          }
          const constructor_ = fnIdSome(member.func);
          if (!(constructor_ !== null && member.kind === MemberKind.Constructor)) continue;
          const self = file.fns[constructor_].params;
          const fromStart = self.start;
          const end = (self.start + self.len) >>> 0;
          for (let i = fromStart; i < end; i++) {
            const parameter = file.params[paramIdFrom(i)];
            if ((parameter.flags & FLAGS_PARAMETER_PROPERTY) === 0) continue;
            const binding = syntax.bindingSlot(parameter.pat, parameter.ty, (parameter.flags & FLAGS_OPTIONAL) !== 0);
            if (binding === null) continue;
            const k = index >>> 0;
            const bindingK = binding.key;
            if (!outputMembers.has([k, bindingK])) {
              add(0, concat(letters("declare "), module.text(parameter.pos, binding.end).bytes(), letters(";")).bytes());
            }
          }
        }
      }
    }
  }

  finish(this: Pinned<Transfer>): TypedText {
    const { javascript, output } = this;
    const outputFile = this.output.file;
    this.hoisted.add(this.linked.hoisted.bytes());
    const range = outputFile.body.range();
    const all = outputFile.ids;
    const [from, to] = range;
    let first: Stmt | null = null;
    for (let i = from; i < to; i++) {
      const statement = outputFile.stmts[stmtIdFrom(all[i])];
      const kind = statement.kind;
      if (!(
        kind.kind === StmtKindTag.Expr &&
        outputFile.exprs[kind.value].kind.kind === ExprKindTag.String &&
        output.parentheses(kind.value).length === 0
      )) {
        first = statement;
        break;
      }
    }
    if (first !== null) {
      const start = first.start;
      const order: Order = { kind: OrderKind.Line };
      const x = pinned(this.hoisted.taken());
      this.insertions.add(start, order, x);
    }
    const text = pinned(this.insertions.moved().withApply(javascript));
    if (this.hoisted.length !== 0 && text.length !== 0 && !endsWithText(text.bytes(), "\n")) {
      throw new ThrownTypedFilesError({ kind: TypedFilesErrorKind.NoFinalLineBreak });
    }
    text.add(this.hoisted.bytes());
    const hasDefaultExport = output.hasDefaultExport();
    return new TypedText(
      text.moved(),
      this.droppedCasts,
      hasDefaultExport,
      vecOf(this.linked.modulesOfUntypedValues.all().map(x => pinned(x.clone()))),
      /* source */ null,
    );
  }
}

const TYPED_EXTENSIONS: [[Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes]] = [
  [letters(".js"), letters(".aot.ts")],
  [letters(".mjs"), letters(".aot.mts")],
  [letters(".cjs"), letters(".aot.cts")],
];

export function typedPathBeside(javascript: Bytes): Pinned<Buf> | null {
  let found: Pinned<Buf> | null = null;
  for (const item of [TYPED_EXTENSIONS[0], TYPED_EXTENSIONS[1], TYPED_EXTENSIONS[2]] as const) {
    const f = ([from, to]: [Bytes, Bytes]): Pinned<Buf> | null => {
      const rest = stripSuffixBytes(javascript, from);
      if (rest === null) return null;
      return concat(rest, to);
    };
    const buf = f(item);
    if (buf !== null) {
      found = buf;
      break;
    }
  }
  return found;
}

export function javascriptPathBeside(typed: Bytes): Pinned<Buf> | null {
  let found: Pinned<Buf> | null = null;
  for (const item of [TYPED_EXTENSIONS[0], TYPED_EXTENSIONS[1], TYPED_EXTENSIONS[2]] as const) {
    const f = ([to, from]: [Bytes, Bytes]): Pinned<Buf> | null => {
      const rest = stripSuffixBytes(typed, from);
      if (rest === null) return null;
      return concat(rest, to);
    };
    const buf = f(item);
    if (buf !== null) {
      found = buf;
      break;
    }
  }
  return found;
}

function ancestors(path: Bytes): Successors<Bytes> {
  return new Successors<Bytes>(path, path2 => {
    const x = lastPositionFrom(0, path2.length, i => {
      const byte = path2[i];
      return byte === ch("/");
    });
    if (x === null) return null;
    return x > 0 ? cut(path2, 0, x) : null;
  });
}

function absolute(directory: Bytes, path: Bytes): Buf {
  let parts: Pinned<Vec<Bytes>>;
  if (startsWithText(path, "/")) {
    parts = new Vec<Bytes>();
  } else {
    const iterator = split(directory, letters("/"));
    const all = pinned(new Vec<Bytes>());
    for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
      if (part.length === 0) continue;
      all.push(part);
    }
    parts = all;
  }
  const iterator = split(path, letters("/"));
  for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
    if (!(part.length === 0 || (part.length === 1 && part[0] === ch(".")))) {
      if (isText(part, "..")) {
        if (parts.length > 0) parts.pop();
      } else {
        parts.push(part);
      }
    }
  }
  const all = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) all.push(ch("/"));
    isFirst = false;
    all.add(part);
  }
  return concat(letters("/"), all.bytes());
}

function addTypesBySourceMap(path: Bytes, javascript: Bytes, sourceMap: Bytes, bundle: Bundle): TypedText {
  const sourceMap2 = parseJsonObject(sourceMap);
  if (sourceMap2 === null) {
    throw new ThrownTypedFilesError({ kind: TypedFilesErrorKind.SourceMapNotJson });
  }
  const json = jsonGet(sourceMap2, letters("sources"));
  const jsons = json !== null ? jsonAsArray(json) : null;
  const all: Lasting<Json[]> = jsons !== null ? jsons : [];
  const paths = mappedList<Json, Bytes>(all, item => jsonAsStr(item) ?? NOTHING);
  const json2 = jsonGet(sourceMap2, letters("sourcesContent"));
  const jsons2 = json2 !== null ? jsonAsArray(json2) : null;
  const jsons3: Lasting<Json[]> = jsons2 !== null ? jsons2 : [];
  const texts = mappedList<Json, Bytes>(jsons3, item => jsonAsStr(item) ?? NOTHING);
  if (paths.length !== texts.length) {
    throw new ThrownTypedFilesError({ kind: TypedFilesErrorKind.SourceMapWithoutSources });
  }
  const directory = cut(path, 0, immutableLastIndexOfChar(path, ch("/")) ?? 0);
  const bytess = paths.all();
  const paths2 = pinned(new Vec<Pinned<Buf>>());
  paths2.reserve(bytess.length);
  for (const item of bytess) {
    const iterator = pinned(ancestors(directory));
    let found: Pinned<Buf> | null = null as Pinned<Buf> | null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const path = pinned(absolute(next, item));
      if (bundle.modules.some(x => isSame(x.path, path.bytes()))) {
        found = path;
        break;
      }
    }
    paths2.push(found ?? absolute(directory, item));
  }
  const bufs = paths2.all();
  const textsBytess = texts.all();
  const count = Math.min(bufs.length, textsBytess.length);
  const sources = pinned(new Vec<Source>());
  sources.reserve(count);
  for (let i = 0; i < count; i++) {
    sources.push(new Source(bufs[i].bytes(), textsBytess[i]));
  }
  const json3 = jsonGet(sourceMap2, letters("mappings"));
  const mappings = json3 !== null ? jsonAsStr(json3) : null;
  if (mappings === null) {
    throw new ThrownTypedFilesError({ kind: TypedFilesErrorKind.SourceMapWithoutMappings });
  }
  const typed = pinned(addTypes(path, javascript, mappings, sources.all(), bundle));
  let buf: Pinned<Buf> | null;
  if (paths2.length > 0) {
    const path = paths2.room[0];
    buf = bundle.modules.some(x => isSame(x.path, path.bytes())) ? paths2.room[0] : null;
  } else {
    buf = null;
  }
  return new TypedText(
    typed.text.moved(),
    typed.droppedCasts,
    typed.hasDefaultExport,
    typed.modulesOfUntypedValues.moved(),
    /* source */ buf !== null ? buf.clone() : null,
  );
}

const enum TargetKind {
  Declaration,
  Module,
}
type Target =
  | { readonly kind: TargetKind.Declaration; readonly path: Bytes; readonly name: Bytes }
  | { readonly kind: TargetKind.Module; readonly path: Bytes };

export class ModuleTypes implements Value {
  constructor(
    public path: Bytes,
    public text: Bytes,
    readonly references: Inline<Pinned<Vec<[u32, Target]>>>,
    readonly enumObjects: Inline<Pinned<Vec<u32>>>,
    readonly exports: Inline<Pinned<Vec<[Bytes, Target]>>>,
    readonly constants: Inline<Pinned<Vec<[u32, Bytes]>>>,
    readonly functionsReturningUndefined: Inline<Pinned<Vec<u32>>>,
    readonly globals: Inline<Pinned<Vec<u32>>>,
    readonly augmentedModules: Inline<Pinned<Vec<[u32, Bytes]>>>,
    readonly locals: Inline<Pinned<Vec<[u32, u32]>>>,
    public emittedDeclarations: Bytes,
  ) {}

  moved(): ModuleTypes {
    return new ModuleTypes(
      this.path,
      this.text,
      this.references.moved(),
      this.enumObjects.moved(),
      this.exports.moved(),
      this.constants.moved(),
      this.functionsReturningUndefined.moved(),
      this.globals.moved(),
      this.augmentedModules.moved(),
      this.locals.moved(),
      this.emittedDeclarations,
    );
  }

  become(this: Pinned<ModuleTypes>, other: ModuleTypes): void {
    this.path = other.path;
    this.text = other.text;
    this.references.become(other.references);
    this.enumObjects.become(other.enumObjects);
    this.exports.become(other.exports);
    this.constants.become(other.constants);
    this.functionsReturningUndefined.become(other.functionsReturningUndefined);
    this.globals.become(other.globals);
    this.augmentedModules.become(other.augmentedModules);
    this.locals.become(other.locals);
    this.emittedDeclarations = other.emittedDeclarations;
  }

  constantType(this: Pinned<ModuleTypes>, binding: u32): Bytes | null {
    const result = this.constants.all().find(item => item[0] === binding) ?? null;
    return result !== null ? result[1] : null;
  }
}

function isProjectSource(checker: Checker, file: FileId): boolean {
  const module = checker.p.files.module(file);
  const kind = module.facts.kind;
  return (
    (kind === FileKind.Ts || kind === FileKind.Tsx || (module.facts.kind === FileKind.Declaration && !module.isLib && module.isModule())) &&
    !module.facts.isJs &&
    !module.isFromExternalLibrary
  );
}

function targetOf(services: Pinned<Services>, isSource: (a: FileId) => Bytes | null, symbol: SymbolRef): Target | null {
  const aliased = services.symbolOp(SymbolOp.Aliased, symbol);
  const aliased2 = aliased !== null && isAliasMergedWithType(services, aliased) ? aliased : null;
  const behind = aliased2 !== null ? services.symbolOp(SymbolOp.Aliased, aliased2) : null;
  let found: Target | null = null;
  for (const item of [behind, aliased, symbol] as const) {
    if (item === null) continue;
    const targetDeclared = targetDeclaredBy(services, isSource, item);
    if (targetDeclared !== null) {
      found = targetDeclared;
      break;
    }
  }
  return found;
}

function isAliasMergedWithType(services: Pinned<Services>, symbol: SymbolRef): boolean {
  "use inline";
  const flags = services.symbolInfo(symbol).flags;
  return (flags & SYMBOL_FLAGS_ALIAS) !== 0 && (flags & SYMBOL_FLAGS_TYPE) !== 0;
}

function aliasMergedWithType(services: Pinned<Services>, symbol: SymbolRef): SymbolRef | null {
  const aliased = services.symbolOp(SymbolOp.Aliased, symbol);
  let found: u32 | null = null;
  for (const item of [symbol, aliased] as const) {
    if (item === null) continue;
    if (isAliasMergedWithType(services, item)) {
      found = item;
      break;
    }
  }
  return found;
}

function targetDeclaredBy(services: Pinned<Services>, isSource: (a: FileId) => Bytes | null, symbol: SymbolRef): Target | null {
  const declarations = pinned(vecCopied(services.declarations(symbol)));
  const all = declarations.all();
  let found: Target | null = null;
  for (const item of all) {
    const target = targetOfDeclaration(services, isSource, item);
    if (target !== null) {
      found = target;
      break;
    }
  }
  return found;
}

function targetOfDeclaration(services: Pinned<Services>, isSource: (a: FileId) => Bytes | null, declaration: NodeRef): Target | null {
  const path = isSource(declaration.file);
  if (path === null) return null;
  if (declaration.node === NODE_FILE) {
    return { kind: TargetKind.Module, path };
  }
  let node: Node = declaration.node;
  for (;;) {
    const parent = servicesNodeParent(services, new NodeRef(declaration.file, node));
    if (parent === NODE_FILE) break;
    switch (servicesNodeKind(services, new NodeRef(declaration.file, parent))) {
      case Kind.VariableDeclarationList:
      case Kind.VariableStatement:
      case Kind.VariableDeclaration:
      case Kind.BindingElement:
      case Kind.ObjectBindingPattern:
      case Kind.ArrayBindingPattern:
      case Kind.NamedImports:
      case Kind.ImportClause:
      case Kind.ImportDeclaration:
        node = parent;
        break;
      default:
        return null;
    }
  }
  if (servicesNodeKind(services, declaration) === Kind.ExportAssignment) {
    return { kind: TargetKind.Declaration, path, name: letters("default") };
  }
  const name = servicesNodeChild(services, declaration, Child.Name);
  const name2 = servicesNodeText(services, new NodeRef(declaration.file, name));
  return name2.length !== 0 ? { kind: TargetKind.Declaration, path, name: kept(name2) } : null;
}

export function moduleTypes(checker: Checker, file: FileId): Pinned<ModuleTypes> | null {
  if (!isProjectSource(checker, file)) return null;
  const count = checker.p.files.modules.length;
  const paths = pinned(new Vec<Bytes | null>());
  paths.reserve(count);
  for (let i = 0; i < count; i++) {
    paths.push(isProjectSource(checker, i) ? kept(checker.p.files.module(i).path.pretty) : null);
  }
  const isSource = (file: FileId): Bytes | null => {
    let bytes: Bytes | null | undefined;
    if (file < paths.length) {
      const path = paths.room[file];
      bytes = path !== null ? kept(path) : null;
    } else {
      bytes = undefined;
    }
    return bytes !== undefined ? bytes : null;
  };
  const hir = checkerHir(checker, file);
  const typeRanges = pinned(new Syntax(hir, cowDeref_U8s(hir.text)).typeRanges());
  const path = paths.room[file];
  const path2 = path !== null ? kept(path) : null;
  if (path2 === null) return null;
  return withServices_ModuleTypesFn(checker, file, null, services => {
    const references = pinned(new Vec<[u32, Target]>());
    const globals = pinned(new Vec<u32>());
    const locals = pinned(new Vec<[u32, u32]>());
    const names = hir.names;
    for (let index = 0; index < names.length; index++) {
      const name = names[index];
      const node: NodeRef = new NodeRef(file, hir.node<NameId>(index >>> 0, nameIdToNode));
      const symbol = servicesSymbolAtLocation(services, node);
      if (symbol === null) continue;
      const isWholeName = !name.isQualified() && holdsFor(index + 1, at => !(at < hir.names.length && hir.names[at].isQualified()));
      const aliasMerged = aliasMergedWithType(services, symbol);
      const merged = aliasMerged !== null && isWholeName ? aliasMerged : null;
      const at = name.pos();
      const symbol2 = merged ?? symbol;
      const isHead = !name.isQualified();
      const isOwnType = merged !== null;
      const target = isOwnType ? targetDeclaredBy(services, isSource, symbol2) : targetOf(services, isSource, symbol2);
      if (target !== null) {
        references.push([at, target]);
      } else if (target === null && isHead) {
        const declarations = services.declarations(symbol2);
        if (declarations.length > 0) {
          const declaration = declarations[0];
          if (isSource(declaration.file) === null) {
            globals.push(at);
            continue;
          }
        }
        if (declarations.length > 0) {
          const declaration = declarations[0];
          if (declaration.file === file) {
            const name = servicesNodeChild(services, declaration, Child.Name);
            locals.push([at, servicesNodeSpan(services, new NodeRef(file, name))[0]]);
          }
        }
      }
    }
    const exprs = hir.exprs;
    for (let i = 0; i < exprs.length; i++) {
      const expr = exprs[i];
      if (!isInside(typeRanges.all(), expr.pos)) continue;
      const kind = expr.kind;
      let at: u32;
      if (kind.kind === ExprKindTag.Ident) {
        at = expr.pos;
      } else if (kind.kind === ExprKindTag.Dot) {
        at = fileInNamePos(hir, i >>> 0);
      } else {
        continue;
      }
      const symbol = servicesSymbolAtLocation(services, new NodeRef(file, hir.node<ExprId>(i >>> 0, exprIdToNode)));
      if (symbol !== null) {
        const isHead = expr.kind.kind === ExprKindTag.Ident;
        const target = targetOf(services, isSource, symbol);
        if (target !== null) {
          references.push([at, target]);
        } else if (target === null && isHead) {
          const declarations = services.declarations(symbol);
          if (declarations.length > 0) {
            const declaration = declarations[0];
            if (isSource(declaration.file) === null) {
              globals.push(at);
              continue;
            }
          }
          if (declarations.length > 0) {
            const declaration = declarations[0];
            if (declaration.file === file) {
              const name = servicesNodeChild(services, declaration, Child.Name);
              locals.push([at, servicesNodeSpan(services, new NodeRef(file, name))[0]]);
            }
          }
        }
      }
    }
    const enumObjects = pinned(new Vec<u32>());
    for (const expr of hir.exprs) {
      const kind = expr.kind;
      if (kind.kind !== ExprKindTag.Dot) continue;
      const obj = kind.obj;
      if (obj >= hir.exprs.length) continue;
      const object = hir.exprs[obj];
      const object2: Expr | null = object.kind.kind === ExprKindTag.Ident ? hir.exprs[obj] : null;
      if (object2 === null) continue;
      const symbol = servicesSymbolAtLocation(services, new NodeRef(file, hir.node<ExprId>(obj, exprIdToNode)));
      if (symbol === null) continue;
      const aliased = services.symbolOp(SymbolOp.Aliased, symbol) ?? symbol;
      if ((services.symbolInfo(aliased).flags & SYMBOL_FLAGS_ENUM) !== 0) {
        const target = targetOf(services, isSource, symbol);
        if (target !== null) {
          references.push([object2.pos, target]);
          enumObjects.push(object2.pos);
        }
      }
    }
    const exports = pinned(new Vec<[Bytes, Target]>());
    const module = servicesSymbolAtLocation(services, new NodeRef(file, NODE_FILE));
    if (module !== null) {
      for (const exported of services.symbolTable(SymbolTable.ExportsOfModule, module)) {
        const name = kept(services.symbolInfo(exported).name);
        const value = targetOf(services, isSource, exported);
        const merged2 = aliasMergedWithType(services, exported);
        const target = merged2 !== null ? targetDeclaredBy(services, isSource, merged2) : null;
        const merged = target !== null && !(value !== null && equalsTarget(value, target)) ? target : null;
        const targets: Lasting<Target[]> = merged !== null ? [merged] : [];
        const targets2: Lasting<Target[]> = value !== null ? [value] : [];
        for (const target of targets) {
          exports.push([kept(name), target]);
        }
        for (const item of targets2) {
          exports.push([kept(name), item]);
        }
      }
    }
    const constants = pinned(new Vec<[u32, Bytes]>());
    const range = hir.body.range();
    const ids = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const id = stmtIdFrom(ids[i]);
      const kind = hir.stmts[id].kind;
      const span = kind.kind === StmtKindTag.Var ? kind.value : null;
      if (span === null) continue;
      const fromStart = span.start;
      const end = (span.start + span.len) >>> 0;
      for (let i2 = fromStart; i2 < end; i2++) {
        const id = varDeclIdFrom(i2);
        const declaration = hir.varDecls[id];
        const holds =
          declaration.kind !== VarKind.Const ||
          typeNodeIdIsSome(declaration.ty) ||
          (declaration.flags & FLAGS_AMBIENT) !== 0 ||
          hir.pats[declaration.pat].kind.kind !== PatKindTag.Ident;
        if (holds) continue;
        const ty = servicesTypeAtLocation(services, new NodeRef(file, hir.node<VarDeclId>(id, varDeclIdToNode)));
        const flags = servicesTypeFlags(services, ty);
        const namesNothing = TYPE_FLAGS_STRING_LITERAL | TYPE_FLAGS_NUMBER_LITERAL | TYPE_FLAGS_BIG_INT_LITERAL | TYPE_FLAGS_INTRINSIC;
        if ((flags & TYPE_FLAGS_UNIQUE_ES_SYMBOL) !== 0) {
          constants.push([hir.pats[declaration.pat].pos, letters("unique symbol")]);
        } else if ((flags & namesNothing) !== 0 && (flags & TYPE_FLAGS_ENUM_LITERAL) === 0) {
          const pos = hir.pats[declaration.pat].pos;
          const buffer = pinned(servicesTypeToString(services, ty, null, TYPE_FORMAT_FLAGS_DEFAULT | TYPE_FORMAT_FLAGS_NO_TRUNCATION));
          constants.push([pos, buffer.bytes()]);
        }
      }
    }
    const functionsReturningUndefined = pinned(new Vec<u32>());
    const fns = hir.fns;
    for (let i = 0; i < fns.length; i++) {
      const function_ = fns[i];
      if (!(typeNodeIdIsNone(function_.ret) && Syntax.hasJavascript(function_))) continue;
      const signature = servicesSignatureFromDeclaration(services, new NodeRef(file, hir.node<FnId>(i >>> 0, fnIdToNode)));
      if (signature !== null && services.returnTypeOfSignature(signature) === TYPE_ID_UNDEFINED)
        functionsReturningUndefined.push(Syntax.functionKey(function_));
    }
    const syntax = new Syntax(hir, cowDeref_U8s(hir.text));
    const augmentedModules = pinned(new Vec<[u32, Bytes]>());
    const range2 = hir.body.range();
    const ids2 = hir.ids;
    const [from2, to2] = range2;
    for (let i = from2; i < to2; i++) {
      const statement = hir.stmts[stmtIdFrom(ids2[i])];
      const kind = statement.kind;
      if (kind.kind !== StmtKindTag.Module) continue;
      const declared = kind.value;
      const list = hir.modules;
      const moduleName = (list !== null ? list.all() : [])[declared].name;
      if (moduleName.kind === ModuleNameKind.String) {
        const list = hir.modules;
        const bytes = syntax.word((list !== null ? list.all() : [])[declared].namePos);
        if (bytes.length >= 2) {
          const specifier = cut(bytes, 1, bytes.length - 1);
          const moduleName = servicesResolveModuleName(services, specifier);
          const path = moduleName !== null ? isSource(moduleName) : null;
          if (path !== null) augmentedModules.push([statement.start, path]);
        }
      }
    }
    return new ModuleTypes(
      path2,
      kept(cowDeref_U8s(hir.text)),
      references.moved(),
      enumObjects.moved(),
      exports.moved(),
      constants.moved(),
      functionsReturningUndefined.moved(),
      globals.moved(),
      augmentedModules.moved(),
      locals.moved(),
      /* emittedDeclarations */ NOTHING,
    );
  });
}

export class Output implements Value {
  constructor(
    public path: Bytes,
    public javascript: Bytes,
    public sourceMap: Bytes,
    public entryPoint: Bytes | null,
  ) {}

  moved(): Output {
    return new Output(this.path, this.javascript, this.sourceMap, this.entryPoint);
  }

  become(this: Pinned<Output>, other: Output): void {
    this.path = other.path;
    this.javascript = other.javascript;
    this.sourceMap = other.sourceMap;
    this.entryPoint = other.entryPoint;
  }
}

export const enum TypedFilesErrorKind {
  NotTypeScript,
  MappingsNotBase64,
  NoFinalLineBreak,
  SourceMapNotJson,
  SourceMapWithoutSources,
  SourceMapWithoutMappings,
  NotNamedJavaScript,
  InOutput,
}
export type TypedFilesError =
  | { readonly kind: TypedFilesErrorKind.NotTypeScript; readonly path: Pinned<Buf>; readonly offset: u32 }
  | { readonly kind: TypedFilesErrorKind.MappingsNotBase64 }
  | { readonly kind: TypedFilesErrorKind.NoFinalLineBreak }
  | { readonly kind: TypedFilesErrorKind.SourceMapNotJson }
  | { readonly kind: TypedFilesErrorKind.SourceMapWithoutSources }
  | { readonly kind: TypedFilesErrorKind.SourceMapWithoutMappings }
  | { readonly kind: TypedFilesErrorKind.NotNamedJavaScript; readonly path: Pinned<Buf> }
  | { readonly kind: TypedFilesErrorKind.InOutput; readonly path: Pinned<Buf>; readonly why: Gc<Ref<TypedFilesError>> };

export function typedFilesErrorFmt(self: TypedFilesError, f: Formatter): true | null {
  switch (self.kind) {
    case TypedFilesErrorKind.NotTypeScript: {
      const { path, offset } = self;
      f.add(`${asUtf8(path.bytes())} does not parse as TypeScript (offset ${offset})`);
      return true;
    }
    case TypedFilesErrorKind.MappingsNotBase64:
      f.add("the source map has a character that is not base64");
      return true;
    case TypedFilesErrorKind.NoFinalLineBreak:
      f.add("the JavaScript does not end with a line break");
      return true;
    case TypedFilesErrorKind.SourceMapNotJson:
      f.add("the source map is not JSON");
      return true;
    case TypedFilesErrorKind.SourceMapWithoutSources:
      f.add("the source map does not hold the text of its sources");
      return true;
    case TypedFilesErrorKind.SourceMapWithoutMappings:
      f.add("the source map has no mappings");
      return true;
    case TypedFilesErrorKind.NotNamedJavaScript:
      f.add(`${asUtf8(self.path.bytes())} is not named .js, .mjs or .cjs`);
      return true;
    case TypedFilesErrorKind.InOutput: {
      const { path, why } = self;
      f.add(`${asUtf8(path.bytes())}: ${formatted(f => typedFilesErrorFmt(why.value, f))}`);
      return true;
    }
  }
}

export class TypedFiles implements Value {
  constructor(
    readonly modulesOfUntypedValues: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly typed: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    readonly declarationsWhileChecked: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
  ) {}

  moved(): TypedFiles {
    return new TypedFiles(this.modulesOfUntypedValues.moved(), this.typed.moved(), this.declarationsWhileChecked.moved());
  }
}

function inside(directory: Bytes, path: Bytes): Bytes | null {
  "use inline";
  const rest = stripPrefixBytes(path, directory);
  if (rest === null) return null;
  return stripPrefix(rest, "/");
}

function emittedDeclarationsPath(source: Bytes): Pinned<Buf> | null {
  let found: [Bytes, Bytes] | null = null;
  for (const item of EXTENSIONS) {
    const from = item[0];
    if (endsWith(source, from)) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  const [from, to] = found;
  return to.length !== 0 ? concat(cut(source, 0, source.length - from.length), to) : null;
}

const EXTENSIONS: Lasting<[Bytes, Bytes][]> = [
  [letters(".d.ts"), NOTHING],
  [letters(".d.mts"), NOTHING],
  [letters(".d.cts"), NOTHING],
  [letters(".ts"), letters(".d.ts")],
  [letters(".tsx"), letters(".d.ts")],
  [letters(".mts"), letters(".d.mts")],
  [letters(".cts"), letters(".d.cts")],
];

export function tsconfigOfSources(outputs: Lasting<Output[]>, modules: Lasting<ModuleTypes[]>): Pinned<Buf> | null {
  let found: Bytes | null = null;
  for (const output of outputs) {
    const entryPoint = output.entryPoint;
    if (entryPoint !== null) {
      found = entryPoint;
      break;
    }
  }
  const source: Bytes | null = found ?? (modules.length > 0 ? modules[0].path : null);
  if (source === null) return null;
  return tsconfigOfPackage(source);
}

export function tsconfigOfPackage(source: Bytes): Pinned<Buf> | null {
  using disk = pinned(Disk.withAlreadyRead(1, HashMap.default2(OfBuf), source));
  const host: DynHost = new DiskAsHost(disk);
  const iterator = pinned(ancestors(source));
  let dir: Bytes | null = null;
  let count = 0;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    dir = next;
    break;
  }
  if (dir === null) return null;
  const configOfPackage = findConfigOfPackage(host, dir);
  if (configOfPackage === null) return null;
  return Buf.of(toNative(configOfPackage.bytes()));
}

export function emittedDeclarationsOf(modules: Lasting<ModuleTypes[]>, sources: Lasting<Pinned<Buf>[]>): Vec<[Pinned<Buf>, Pinned<Buf>]> {
  const all = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  for (const module of modules) {
    if (!(module.emittedDeclarations.length !== 0 && sources.some(x => isSame(x.bytes(), module.path)))) continue;
    const f = (module: Pinned<ModuleTypes>): [Pinned<Buf>, Pinned<Buf>] | null => {
      const declarationsPath = emittedDeclarationsPath(module.path);
      if (declarationsPath === null) return null;
      return [declarationsPath, Buf.of(module.emittedDeclarations)];
    };
    const buf = f(module);
    if (buf === null) continue;
    all.push(buf);
  }
  return all.moved();
}

function typedOutputs(
  outdir: Bytes,
  outputs: Lasting<Output[]>,
  modules: Lasting<ModuleTypes[]>,
  emittedDeclarations: Lasting<ModuleTypes[]>,
): Vec<[Pinned<Buf>, Pinned<TypedText>]> {
  const outdir2 = stripSuffix(outdir, "/") ?? outdir;
  const found = pinned(new Vec<[Pinned<Buf>, Pinned<TypedText>]>());
  for (const output of outputs) {
    const shown = inside(outdir2, output.path) ?? output.path;
    const bundle: Bundle = new Bundle(modules, emittedDeclarations, output.entryPoint);
    let typed: Pinned<TypedText>;
    try {
      typed = addTypesBySourceMap(output.path, output.javascript, output.sourceMap, bundle);
    } catch (e) {
      if (!(e instanceof ThrownTypedFilesError)) throw e;
      throw new ThrownTypedFilesError({
        kind: TypedFilesErrorKind.InOutput,
        path: pinned(Buf.of(shown)),
        why: boxed<TypedFilesError>(e.error),
      });
    }
    const typedPath = typedPathBeside(output.path);
    if (typedPath === null) {
      throw new ThrownTypedFilesError({ kind: TypedFilesErrorKind.NotNamedJavaScript, path: pinned(Buf.of(shown)) });
    }
    found.push([typedPath, typed]);
  }
  const all = found.all();
  for (let i = 0; i < all.length; i++) {
    const [typedPath, typed] = all[i];
    typed.text.become(importTypedOutputs(typedPath.bytes(), typed.text.bytes(), outputs));
  }
  return found.moved();
}

function importTypedOutputs(typedPath: Bytes, text: Bytes, outputs: Lasting<Output[]>): Buf {
  if (outputs.length < 2) return Buf.of(text);
  using session = pinned(Session.new());
  const atoms = Interner.newIn(session);
  const file = parse(session, atoms, typedPath, text);
  const iterator = pinned(ancestors(typedPath));
  let found: Bytes | null = null;
  let count = 0;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    found = next;
    break;
  }
  const directory = found ?? letters("/");
  const all = file.specifierUses;
  const replacements = pinned(new Vec<[usize, usize, Pinned<Buf>]>());
  for (const item of all) {
    const f = (used: SpecifierUse): [usize, usize, Pinned<Buf>] | null => {
      const specifier = atoms.bytes(used.spec);
      const isRelative = startsWithText(specifier, "./") || startsWithText(specifier, "../");
      const target: Pinned<Buf> | null = isRelative ? absolute(directory, specifier) : null;
      if (target === null) return null;
      if ((outputs.find(item => isSame(item.path, target.bytes())) ?? null) === null) return null;
      const start = used.pos + 1;
      const to = start + specifier.length;
      if (!(start <= to && to <= text.length)) return null;
      const written = cut(text, start, to);
      if (!isSame(written, specifier)) return null;
      const x = start + specifier.length;
      const pathBeside = typedPathBeside(specifier);
      if (pathBeside === null) return null;
      return [start, x, pathBeside];
    };
    const buf = f(item);
    if (buf === null) continue;
    replacements.push(buf);
  }
  sharedSortUnstable_UsizeAndUsizeAndVecU8(replacements.all());
  replacements.dedup((x, y) => {
    const buffer = x[2];
    const buffer2 = y[2];
    return x[0] === y[0] && x[1] === y[1] && isSame(buffer.bytes(), buffer2.bytes());
  });
  const rewritten = pinned(Buf.of(text));
  const bufs = replacements.all();
  for (let i = bufs.length - 1; i >= 0; i--) {
    const [start, end, specifier] = bufs[i];
    const buf = pinned(new Buf());
    buf.reserve(specifier.length);
    for (const item of specifier.bytes()) {
      buf.push(item);
    }
    rewritten.splice(start, end, buf);
  }
  return rewritten.moved();
}

export function annotateImplicitAny(typed: Lasting<[Pinned<Buf>, Pinned<Buf>][]>, diagnostics: Lasting<DriverDiagnostic[]>): boolean {
  let isChanged: boolean = false;
  for (let i = 0; i < typed.length; i++) {
    const [path, text] = typed[i];
    const inThisFile = pinned(fromNative(path.bytes()));
    const places = pinned(new Vec<[usize, Bytes]>());
    for (const diagnostic of diagnostics) {
      if (!isSame(diagnostic.path.bytes(), inThisFile.bytes())) continue;
      const bytes: [usize, Bytes] | null =
        diagnostic.code === 7006 || diagnostic.code === 7034
          ? [diagnostic.end, letters(": any")]
          : diagnostic.code === 7019
            ? [diagnostic.end, letters(": any[]")]
            : null;
      if (bytes === null) continue;
      places.push(bytes);
    }
    sharedSortUnstable7<usize>(places.all());
    places.dedup((x, y) => x[0] === y[0] && isSame(x[1], y[1]));
    const written = pinned(text.clone());
    const bytess = places.all();
    for (let i2 = bytess.length - 1; i2 >= 0; i2--) {
      const item = bytess[i2];
      if (item[0] > text.length) continue;
      const [at, annotation] = item;
      const at2 = at < text.length && text.room[at] === ch("?") ? at + 1 : at;
      const buf = pinned(new Buf());
      buf.reserve(annotation.length);
      for (const item of annotation) {
        buf.push(item);
      }
      written.splice(at2, at2, buf);
    }
    if (places.length !== 0) {
      const erased = eraseTypes(path.bytes(), written.bytes());
      if (erased !== null) {
        const types = eraseTypes(path.bytes(), text.bytes());
        if (types !== null && isSame(types.bytes(), erased.bytes())) {
          text.become(written);
          isChanged = true;
        }
      }
    }
  }
  return isChanged;
}

export function buildTypedFiles(
  outdir: Bytes,
  outputs: Lasting<Output[]>,
  modules: Lasting<ModuleTypes[]>,
  emittedDeclarations: Lasting<ModuleTypes[]>,
): TypedFiles {
  const outdir2 = stripSuffix(outdir, "/") ?? outdir;
  const found = pinned(
    new TypedFiles(new Vec<Pinned<Buf>>(), new Vec<[Pinned<Buf>, Pinned<Buf>]>(), new Vec<[Pinned<Buf>, Pinned<Buf>]>()),
  );
  const all = typedOutputs(outdir2, outputs, modules, emittedDeclarations).all();
  const count = Math.min(outputs.length, all.length);
  for (let i = 0; i < count; i++) {
    const item = all[i];
    const output = outputs[i];
    const [typedPath, typed] = item;
    found.modulesOfUntypedValues.add(typed.modulesOfUntypedValues.all());
    if (outputs.length > 1) {
      const stem = stripSuffix(output.path, ".js");
      if (stem !== null) {
        const path = typedPath.bytes();
        const lastIndex = immutableLastIndexOfChar(path, ch("/"));
        const name = pinned(Buf.of(cut(path, lastIndex !== null ? lastIndex + 1 : 0)));
        const name2 = name.bytes();
        const default_ = typed.hasDefaultExport ? `export { default } from "./${asUtf8(name2)}";\n` : "";
        found.declarationsWhileChecked.push([
          concat(stem, letters(".d.ts")),
          Buf.ofText(`export * from "./${asUtf8(name2)}";\n${default_}`),
        ]);
        const typedSource = typed.source;
        let fromSource: Pinned<Buf> | null;
        if (typedSource !== null) {
          const path = typedSource.bytes();
          fromSource = getRelativePathFromDirectory(
            Buf.of(cut(path, 0, immutableLastIndexOfChar(path, ch("/")) ?? 0)).bytes(),
            typedPath.bytes(),
            true,
          );
        } else {
          fromSource = null;
        }
        const source = typed.source;
        if (source !== null && fromSource !== null && !isSame(fromSource.bytes(), typedPath.bytes())) {
          const typedFile = startsWithText(fromSource.bytes(), "../") ? fromSource : pinned(concat(letters("./"), fromSource.bytes()));
          const typedFile2 = typedFile.bytes();
          const default2 = typed.hasDefaultExport ? `export { default } from "${asUtf8(typedFile2)}";\n` : "";
          found.declarationsWhileChecked.push([source, Buf.ofText(`export * from "${asUtf8(typedFile2)}";\n${default2}`)]);
        }
      }
    }
    found.typed.push([typedPath, typed.text]);
  }
  return found.moved();
}

export class ThrownTypedFilesError {
  constructor(readonly error: TypedFilesError) {}
}
