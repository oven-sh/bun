"use on demand";
"use among threads";
import { holdsFor, orderOf } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned, sortPart } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import {
  BuiltinPath,
  ModuleField,
  ModuleObjectMention,
  ModuleObjectOwner,
  type ModuleObjectUse,
  ModuleObjectUseKind,
  SourceDialect,
} from "../resolve.ts";
import { mayStillBeUndefined } from "./aliases.ts";
import { MentionUseKind, classifyUse, findEndOfRow, isDeleted, isInheritedObjectPrototypeMember } from "./mention-use.ts";
import {
  STEPS_CLIMBED_WITHOUT_NOTES,
  findGlobalHandedOut,
  findGlobalOutOfSightThrough,
  findReceiverHandedToOperands,
  findReceiverHeldAsAnswer,
  isFunctionReadingThis,
  keepsWhatIsLaidOverIt,
  mayReadThis,
  mentionedId,
} from "./mentions.ts";
import { isModuleCache, nameOfModuleCache } from "./module-cache.ts";
import { findMember, findNamedMember } from "./paths.ts";
import { type ExprState, ExprStateKind, ResolvedValue, state as resolverState, valueOf } from "./resolver.ts";
import type { Resolver } from "./written-members.ts";
import { BUILTIN_FLAGS_IS_GLOBAL_OBJECT, Mutability } from "../table/entries.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { canonicalId, existsOn, hasFlag, isCallable, ownMember } from "../../../codegen/aot-builtin-table.ts";
import { KNOWN_get, KNOWN_set, KNOWN_undefined, exports, main as atomMain } from "../../../sema/atom.ts";
import { ParentKind } from "../../../sema/bind/index.ts";
import { BindingTag, CommonJsVariable } from "../../../sema/bind/runtime.ts";
import { ConstantKind, FoldedValueKind } from "../../../sema/fold.ts";
import {
  BinOp,
  EXPR_ID_NONE,
  type Expr,
  type ExprId,
  ExprKindTag,
  type PatId,
  PatKindTag,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  exprIdCmp,
  patPropIdFrom,
  propIdFrom,
} from "../../../sema/hir.ts";
import {
  type MemberKey,
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
} from "../../../sema/hir/expr-flags.ts";
import { OwnRequireKind, answersWithRequire, findOwnRequire, isMadeRequire } from "../../../sema/import-sites/made-requires.ts";
import { type FileInInArena, NodeDataKind } from "../../../sema/node.ts";

const HOLDER_ESCAPED: [ModuleObjectOwner, ModuleObjectUse] = [ModuleObjectOwner.EntryPoint, { kind: ModuleObjectUseKind.HolderEscaped }];

function leadsToMainModule(global: BuiltinId): boolean {
  "use inline";
  return hasFlag(global, BUILTIN_FLAGS_IS_GLOBAL_OBJECT) || canonicalId(global) === BuiltinId.Process;
}

function isMethodOrSlot(member: BuiltinId): boolean {
  "use inline";
  return isCallable(member) || keepsWhatIsLaidOverIt(member);
}

function fieldOf(member: BuiltinId): ModuleField | null {
  "use inline";
  switch (member) {
    case BuiltinId.ModuleObjectId:
      return ModuleField.Id;
    case BuiltinId.ModuleObjectFilename:
      return ModuleField.Filename;
    case BuiltinId.ModuleObjectPath:
      return ModuleField.Path;
    case BuiltinId.ModuleObjectLoaded:
      return ModuleField.Loaded;
    default:
      return null;
  }
}

function someModuleObject(): ResolvedValue {
  return ResolvedValue.object(new BuiltinPath(BuiltinId.ModuleObject, Mutability.ChangesOnItsOwn));
}

export function findModuleObjectIn(location: ResolvedValue): ResolvedValue | null {
  "use inline";
  const canonicalId2 = canonicalId(location.path.id);
  if (
    canonicalId2 === BuiltinId.ModuleRequireMain ||
    canonicalId2 === BuiltinId.ProcessMainModule ||
    canonicalId2 === BuiltinId.ModuleObjectParent
  )
    return someModuleObject();
  return null;
}

export function findListedModule(holder: ResolvedValue, key: MemberKey): ResolvedValue | null {
  const isList = canonicalId(holder.path.id) === BuiltinId.ModuleObjectChildren;
  switch (key.kind) {
    case MemberKeyKind.Computed:
      if (isModuleCache(holder.path.id)) return someModuleObject();
      if (isList) return someModuleObject();
      return null;
    case MemberKeyKind.Name:
      if (isModuleCache(holder.path.id)) return someModuleObject();
      return null;
    case MemberKeyKind.PrivateName:
      return null;
  }
}

function isTestOrDropped(hir: Pinned<FileInInArena>, node: ExprId, statement: StmtId): boolean {
  const kind = hir.stmts[statement].kind;
  switch (kind.kind) {
    case StmtKindTag.Expr:
      return true;
    case StmtKindTag.If:
      return node === kind.test;
    case StmtKindTag.While:
      return node === kind.test;
    case StmtKindTag.DoWhile:
      return node === kind.test;
    case StmtKindTag.For: {
      const { test, update } = kind;
      return node === test || node === update;
    }
    default:
      return false;
  }
}

function madeRequire(): ResolvedValue {
  return ResolvedValue.object(new BuiltinPath(BuiltinId.ModuleRequire, Mutability.ChangesOnItsOwn));
}

export function findMadeRequire(self: Resolver, object: ExprId): ResolvedValue | null {
  const input = self.input;
  const isImported = (): boolean => {
    const ownRequire = findOwnRequire(input.hir, input.bound, input.decisions, object);
    if (ownRequire !== null && (ownRequire.kind === OwnRequireKind.OfOtherFile || ownRequire.kind === OwnRequireKind.MadeInOtherFile))
      return true;
    return false;
  };
  const isMade =
    self.mayHoldMadeRequire &&
    input.dialect === SourceDialect.Program &&
    existsOn(BuiltinId.ModuleRequire, input.platform) &&
    (isMadeRequire(input.hir, input.bound, object) || isImported());
  return isMade ? madeRequire() : null;
}

/** The table in `const { cache } = createRequire(import.meta.url)` and in `make().cache`. */
export function findCreatedRequireCache(self: Resolver, require: ExprId): ResolvedValue | null {
  const input = self.input;
  const isRequire =
    input.dialect === SourceDialect.Program &&
    (findMadeRequire(self, require) !== null || answersWithRequire(input.hir, input.bound, input.decisions, require));
  const cache = findMember(self, madeRequire(), nameOfModuleCache());
  if (cache === null) return null;
  return isRequire ? ResolvedValue.object(cache) : null;
}

export function isNullishConstant(self: Resolver, e: ExprId): boolean {
  const input = self.input;
  const e2 = fileInSkipTypeAssertions(input.hir, e);
  const kind = input.hir.exprs[e2].kind;
  const namesUndefined = kind.kind === ExprKindTag.Ident && kind.value === KNOWN_undefined;
  const isGlobalUndefined =
    namesUndefined &&
    input.bound.binding(e2).kind === BindingTag.Free &&
    input.bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: e2 }) === null;
  if (isGlobalUndefined) return true;
  const constant = input.decisions.constant(input.hir, e2);
  return (
    constant.kind === FoldedValueKind.Constant &&
    (constant.value.kind === ConstantKind.Undefined || constant.value.kind === ConstantKind.Null)
  );
}

export function isOnlyTested(self: Resolver, e: ExprId): boolean {
  const { hir, bound } = self.input;
  let node: ExprId = e;
  let steps: u32 = 0;
  for (;;) {
    steps = (steps + 1) >>> 0;
    if (steps % STEPS_CLIMBED_WITHOUT_NOTES === 0) node = findEndOfRow(self, node);
    const parentOfExpr = bound.parentOfExpr(node);
    if (parentOfExpr.kind !== ParentKind.Expr) {
      if (parentOfExpr.kind === ParentKind.Stmt) {
        const statement = parentOfExpr.value;
        return isTestOrDropped(hir, node, statement);
      }
      return false;
    }
    const parent = parentOfExpr.value;
    const kind = hir.exprs[parent].kind;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.As:
        case ExprKindTag.Satisfies:
        case ExprKindTag.AsConst:
        case ExprKindTag.NonNull:
        case ExprKindTag.Instantiation:
          break matched;
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Not || kind.op === UnOp.Typeof || kind.op === UnOp.Void) return true;
          break;
        case ExprKindTag.Binary:
          switch (kind.op) {
            case BinOp.And:
            case BinOp.Comma: {
              const left = kind.left;
              if (node === left) return true;
              break matched;
            }
            case BinOp.Or:
            case BinOp.Nullish:
              break matched;
            case BinOp.EqEq:
            case BinOp.NotEq:
            case BinOp.EqEqEq:
            case BinOp.NotEqEq: {
              const { left, right } = kind;
              return isNullishConstant(self, node === left ? right : left);
            }
          }
          break;
        case ExprKindTag.Cond: {
          const test = kind.test;
          if (node === test) return true;
          break matched;
        }
      }
      return false;
    }
    node = parent;
  }
}

export function findMemberOf(self: Resolver, object: ExprId): ExprId | null {
  const { hir, bound } = self.input;
  let node: ExprId = object;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(node);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) === null) {
      const key = fileInMemberKey(hir, parent);
      if (key === null) return null;
      const accessed = key[0];
      return accessed === node ? parent : null;
    }
    node = parent;
  }
}

function goesOutOfSight(self: Resolver, e: ExprId): boolean {
  const use = classifyUse(self, e);
  const escapes = use.kind === MentionUseKind.Exposed || use.kind === MentionUseKind.ReadByComputedKey;
  const member = findMemberOf(self, e);
  return escapes && !isOnlyTested(self, e) && !(member !== null && isDeleted(self, member));
}

function isPlainRead(self: Resolver, member: ExprId): boolean {
  "use inline";
  return !self.input.bound.isStoredTo(self.input.hir, member) && !isDeleted(self, member);
}

function findOwner(self: Resolver, object: ExprId): ModuleObjectOwner | null {
  const exprState = resolverState(self, fileInSkipTypeAssertions(self.input.hir, object));
  let value: ResolvedValue;
  let isHeld: boolean;
  if (exprState.kind === ExprStateKind.Builtin) {
    value = exprState.value;
    isHeld = false;
  } else if (exprState.kind === ExprStateKind.Held) {
    value = exprState.value;
    isHeld = true;
  } else {
    return null;
  }
  switch (canonicalId(value.path.id)) {
    case BuiltinId.ModuleObject:
      if (isHeld) return ModuleObjectOwner.Related;
      return ModuleObjectOwner.OwnFile;
    case BuiltinId.ModuleRequireMain:
    case BuiltinId.ProcessMainModule:
      return ModuleObjectOwner.EntryPoint;
    case BuiltinId.ModuleObjectParent:
      return ModuleObjectOwner.Related;
    default:
      return null;
  }
}

function isLocked(self: Resolver, variable: CommonJsVariable): boolean {
  const path = self.commonjs.get(variable);
  return path !== null && path.mutability === Mutability.AlwaysLocked;
}

function isCertainlyOf(self: Resolver, object: ExprId, owner: ModuleObjectOwner): boolean {
  const exprState = resolverState(self, fileInSkipTypeAssertions(self.input.hir, object));
  if (exprState.kind !== ExprStateKind.Builtin) return false;
  const value = exprState.value;
  switch (owner) {
    case ModuleObjectOwner.OwnFile:
      return isLocked(self, CommonJsVariable.Module);
    case ModuleObjectOwner.EntryPoint:
      return canonicalId(value.path.id) === BuiltinId.ModuleRequireMain && isLocked(self, CommonJsVariable.Require);
    default:
      return false;
  }
}

function isWhatItsExportsAreCalledWith(self: Resolver, object: ExprId): boolean {
  const member = findMemberOf(self, object);
  if (member === null) return false;
  const use = classifyUse(self, member);
  if (use.kind !== MentionUseKind.Called) return false;
  const call = use.value;
  const builtinId = mentionedId(resolverState(self, member));
  const id = builtinId !== null ? canonicalId(builtinId) : null;
  return id === BuiltinId.ModuleObjectExports && self.input.hir.exprs[call].kind.kind !== ExprKindTag.New;
}

function isAnsweredWithoutObject(self: Resolver, object: ExprId, owner: ModuleObjectOwner): boolean {
  const member = findMemberOf(self, object);
  if (member === null) return false;
  const builtinId = mentionedId(resolverState(self, member));
  if (builtinId === null) return false;
  const id = canonicalId(builtinId);
  const isCertain2 = isCertainlyOf(self, object, owner);
  const isOfOwnFile = isCertain2 && owner === ModuleObjectOwner.OwnFile;
  switch (id) {
    case BuiltinId.ModuleObjectExports:
      return isOfOwnFile && !isDeleted(self, member);
    case BuiltinId.ModuleObjectPaths:
    case BuiltinId.ModuleRequire:
      return isOfOwnFile && isPlainRead(self, member);
    case BuiltinId.ModuleObjectParent:
    case BuiltinId.ModuleObjectChildren:
      return isPlainRead(self, member);
    default:
      return isCertain2 && fieldOf(id) !== null && isPlainRead(self, member);
  }
}

function namesThisWithin(self: Resolver, range: [u32, u32]): boolean {
  const hir = self.input.hir;
  if (self.placesOfThis === null) {
    const namesThis = (it: Expr): boolean => {
      const kind = it.kind;
      if (kind.kind === ExprKindTag.This || kind.kind === ExprKindTag.Super) return true;
      return false;
    };
    const all = hir.exprs;
    const places = pinned(new Vec<u32>());
    for (const item of all) {
      if (!namesThis(item)) continue;
      places.push(item.pos);
    }
    sortPart(places.room, 0, places.length, (x, y) => orderOf(x, y));
    self.placesOfThis = places;
  }
  const places = self.placesOfThis;
  const first = partitionPoint(places.room, 0, places.length, given => given < range[0]);
  return first < places.length && places.room[first] < range[1];
}

function isGivenExportsByDescriptor(self: Resolver, e: ExprId): boolean {
  const { hir, bound } = self.input;
  const operand = self.outermostAssertionOf(e);
  const parentOfExpr = bound.parentOfExpr(operand);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const user = parentOfExpr.value;
  const kind = hir.exprs[user].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  const boundParentOfExpr = bound.parentOfExpr(user);
  if (boundParentOfExpr.kind !== ParentKind.Stmt) return false;
  const statement = boundParentOfExpr.value;
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  let operands = subarray(all, from, to);
  const callee = mentionedId(resolverState(self, fileInSkipTypeAssertions(hir, hir.calls[call].callee)));
  const defines =
    callee !== null &&
    holdsFor(canonicalId(callee), callee2 =>
      holdsFor(callee2, builtinId => builtinId === BuiltinId.ObjectDefineProperty || builtinId === BuiltinId.ReflectDefineProperty),
    );
  if (!defines || hir.stmts[statement].kind.kind !== StmtKindTag.Expr) return false;
  const left = operands;
  if (left.length > 0) operands = subarray(left, 1);
  if (!(left.length > 0 && left[0] === operand)) return false;
  const left2 = operands;
  if (left2.length > 0) operands = subarray(left2, 1);
  const namesExports =
    left2.length > 0 &&
    holdsFor(left2[0], key =>
      holdsFor(hir.exprs[fileInSkipTypeAssertions(hir, key)].kind, kind => kind.kind === ExprKindTag.String && kind.value === exports),
    );
  const left3 = operands;
  if (left3.length > 0) operands = subarray(left3, 1);
  const descriptor = left3.length > 0 ? hir.exprs[fileInSkipTypeAssertions(hir, left3[0])].kind : null;
  if (!(descriptor !== null && descriptor.kind === ExprKindTag.Object)) return false;
  const members = descriptor.value;
  const fromStart = members.start;
  const end = (members.start + members.len) >>> 0;
  let found: boolean = true;
  for (let i = fromStart; i < end; i++) {
    const member = propIdFrom(i);
    const member2 = hir.props[member];
    const isFunction = hir.exprs[fileInSkipTypeAssertions(hir, member2.value)].kind.kind === ExprKindTag.Fn;
    const kind = member2.kind;
    const key = member2.key;
    const holds =
      kind === PropKind.Method && key.kind === PropKeyKind.Name
        ? true
        : kind === PropKind.Init && key.kind === PropKeyKind.Name
          ? isFunction || (key.value !== KNOWN_get && key.value !== KNOWN_set)
          : false;
    if (!holds) {
      found = false;
      break;
    }
  }
  const fromPos = hir.exprs[user].pos;
  const toEnd = hir.exprs[user].end;
  return namesExports && found && !namesThisWithin(self, [fromPos, toEnd]);
}

function findUseOfObject(self: Resolver, e: ExprId, owner: ModuleObjectOwner): ModuleObjectUse | null {
  if (self.input.bound.isStoredTo(self.input.hir, e)) return { kind: ModuleObjectUseKind.Object };
  if (isOnlyTested(self, e)) {
    if (owner === ModuleObjectOwner.EntryPoint) return { kind: ModuleObjectUseKind.Tested };
    return null;
  }
  switch (classifyUse(self, e).kind) {
    case MentionUseKind.Aliased:
      return null;
    case MentionUseKind.Holder:
      if (isWhatItsExportsAreCalledWith(self, e)) return { kind: ModuleObjectUseKind.Escaped };
      if (isAnsweredWithoutObject(self, e, owner)) return null;
      break;
  }
  if (isGivenExportsByDescriptor(self, e)) return { kind: ModuleObjectUseKind.Object };
  if (goesOutOfSight(self, e)) return { kind: ModuleObjectUseKind.Escaped };
  return { kind: ModuleObjectUseKind.Object };
}

function findUseOfMember(self: Resolver, member: ExprId, id: BuiltinId): [ModuleObjectOwner, ModuleObjectUse] | null {
  const key = fileInMemberKey(self.input.hir, member);
  if (key === null) return null;
  const object = key[0];
  const owner = findOwner(self, object);
  if (owner === null) return null;
  let memberUse: ModuleObjectUse;
  matched: {
    switch (id) {
      case BuiltinId.ModuleObjectChildren:
        if (!isPlainRead(self, member) || goesOutOfSight(self, member)) {
          memberUse = { kind: ModuleObjectUseKind.Escaped };
          break matched;
        }
        memberUse = { kind: ModuleObjectUseKind.Children };
        break matched;
    }
    if (!isPlainRead(self, member)) return null;
    switch (id) {
      case BuiltinId.ModuleObjectParent:
        if (isOnlyTested(self, member)) {
          memberUse = { kind: ModuleObjectUseKind.ParentTested };
          break matched;
        }
        if (goesOutOfSight(self, member)) {
          memberUse = { kind: ModuleObjectUseKind.Escaped };
          break matched;
        }
        memberUse = { kind: ModuleObjectUseKind.Parent };
        break matched;
    }
    if (isCertainlyOf(self, object, owner)) {
      const field = fieldOf(id);
      if (field === null) return null;
      memberUse = { kind: ModuleObjectUseKind.Field, value: field };
      break matched;
    }
    return null;
  }
  return [owner, memberUse];
}

function readsMemberThatItDoesNotName(self: Resolver, holder: BuiltinId, pattern: PatId): boolean {
  const hir = self.input.hir;
  const kind = hir.pats[pattern].kind;
  if (kind.kind !== PatKindTag.Object) return false;
  const props = kind.value;
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  let found: boolean = false;
  for (let i = from; i < end; i++) {
    const prop = patPropIdFrom(i);
    const prop2 = hir.patProps[prop];
    const key = prop2.key;
    if (!(key.kind === PropKeyKind.Name && !prop2.isRest) || isInheritedObjectPrototypeMember(self, holder, key.value)) {
      found = true;
      break;
    }
  }
  return found;
}

function doesHolderEscape(self: Resolver, e: ExprId, holder: BuiltinId): boolean {
  const use = classifyUse(self, e);
  switch (use.kind) {
    case MentionUseKind.Exposed:
      return true;
    case MentionUseKind.Destructured: {
      const pattern = use.value;
      return readsMemberThatItDoesNotName(self, holder, pattern);
    }
    case MentionUseKind.Holder:
    case MentionUseKind.ReadByComputedKey:
    case MentionUseKind.Called:
    case MentionUseKind.Inspected:
    case MentionUseKind.Aliased:
      return false;
  }
}

function isKeptInVar(self: Resolver, e: ExprId): boolean {
  const { hir, bound } = self.input;
  let whole: ExprId = self.outermostAssertionOf(e);
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(whole);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    const kind = hir.exprs[parent].kind;
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.And)) break;
    if (kind.right !== whole) break;
    whole = self.outermostAssertionOf(parent);
  }
  const standsBehindTests = whole !== self.outermostAssertionOf(e);
  const parentOfExpr = bound.parentOfExpr(whole);
  if (parentOfExpr.kind !== ParentKind.VarInit) return false;
  const declarator = parentOfExpr.value;
  const name = hir.varDecls[declarator].pat;
  if (hir.pats[name].kind.kind !== PatKindTag.Ident) return false;
  const initializedBinding = bound.initializedBinding(name);
  const value = valueOf(self, e);
  if (initializedBinding.kind === BindingTag.Symbol && value !== null) {
    const variable = initializedBinding.value;
    return standsBehindTests || mayStillBeUndefined(self, variable, value);
  }
  return false;
}

function storesMethodThatMayReadReceiver(self: Resolver, member: ExprId, holder: BuiltinId): boolean {
  const { hir, bound } = self.input;
  const storedTo = self.outermostAssertionOf(member);
  const asksEveryFunction = holder === BuiltinId.Process || holder === BuiltinId.ModuleRequire;
  const parentOfExpr = bound.parentOfExpr(storedTo);
  if (parentOfExpr.kind !== ParentKind.Expr) return asksEveryFunction;
  const store = parentOfExpr.value;
  const kind = hir.exprs[store].kind;
  if (kind.kind === ExprKindTag.Assign) {
    const { target, value } = kind;
    if (target === storedTo) {
      if (asksEveryFunction) return mayReadThis(self, value);
      return isFunctionReadingThis(self, value);
    }
  }
  return asksEveryFunction;
}

function findHolderThatMemberHandsOn(self: Resolver, member: ExprId): [ModuleObjectOwner, ModuleObjectUse] | null {
  const hir = self.input.hir;
  const id = mentionedId(resolverState(self, member));
  if (id !== null && findGlobalHandedOut(self, member, id) !== null) return HOLDER_ESCAPED;
  const exprId = fileInMemberKey(hir, member);
  if (exprId === null) return null;
  const [holder, key] = exprId;
  const holder2 = mentionedId(resolverState(self, fileInSkipTypeAssertions(hir, holder)));
  if (holder2 === null) return null;
  const holder3 = canonicalId(holder2);
  let handed: [ModuleObjectOwner, ModuleObjectUse];
  if (holder3 === BuiltinId.ModuleRequire) handed = [ModuleObjectOwner.EntryPoint, { kind: ModuleObjectUseKind.Escaped }];
  else if (leadsToMainModule(holder3)) handed = HOLDER_ESCAPED;
  else return null;
  let isHandedOn: boolean;
  if (self.input.bound.isStoredTo(hir, member)) {
    const mayBeMethod = id !== null ? isMethodOrSlot(id) : holder3 === BuiltinId.Process && key.kind === MemberKeyKind.Computed;
    isHandedOn = mayBeMethod && storesMethodThatMayReadReceiver(self, member, holder3);
  } else {
    isHandedOn =
      id !== null && (findReceiverHandedToOperands(self, member, id) !== null || findReceiverHeldAsAnswer(self, member, id) !== null);
  }
  return isHandedOn ? handed : null;
}

function findModuleObjectMention(self: Resolver, e: ExprId): [ModuleObjectOwner, ModuleObjectUse] | null {
  const exprState = resolverState(self, e);
  let value: ResolvedValue;
  let isHeld: boolean;
  if (exprState.kind === ExprStateKind.Builtin) {
    value = exprState.value;
    isHeld = false;
  } else if (exprState.kind === ExprStateKind.Held) {
    value = exprState.value;
    isHeld = true;
  } else {
    return null;
  }
  const escapedUse: ModuleObjectUse = { kind: ModuleObjectUseKind.Escaped };
  const id = canonicalId(value.path.id);
  let owner: ModuleObjectOwner;
  matched: {
    switch (id) {
      case BuiltinId.ModuleObject:
        if (isHeld) {
          const escapes = goesOutOfSight(self, e) || isWhatItsExportsAreCalledWith(self, e);
          return escapes ? [ModuleObjectOwner.Related, escapedUse] : null;
        }
        owner = ModuleObjectOwner.OwnFile;
        break matched;
      case BuiltinId.ModuleObjectChildren:
      case BuiltinId.ModuleObjectParent:
        if (fileInMemberKey(self.input.hir, e) === null) return goesOutOfSight(self, e) ? [ModuleObjectOwner.Related, escapedUse] : null;
        break;
      case BuiltinId.ModuleRequireMain:
      case BuiltinId.ProcessMainModule:
        owner = ModuleObjectOwner.EntryPoint;
        break matched;
      case BuiltinId.ModuleRequire:
        return doesHolderEscape(self, e, BuiltinId.ModuleRequire)
          ? [ModuleObjectOwner.EntryPoint, { kind: ModuleObjectUseKind.Escaped }]
          : null;
      case BuiltinId.Process:
        return doesHolderEscape(self, e, BuiltinId.Process) ? HOLDER_ESCAPED : null;
    }
    if (hasFlag(id, BUILTIN_FLAGS_IS_GLOBAL_OBJECT)) {
      const escapes = doesHolderEscape(self, e, BuiltinId.GlobalThis) || classifyUse(self, e).kind === MentionUseKind.ReadByComputedKey;
      return escapes ? HOLDER_ESCAPED : null;
    }
    switch (id) {
      case BuiltinId.ModuleObjectChildren:
      case BuiltinId.ModuleObjectParent:
        return findUseOfMember(self, e, id);
    }
    if (fieldOf(id) !== null) return findUseOfMember(self, e, id);
    return null;
  }
  const use = classifyUse(self, e);
  let objectUse: ModuleObjectUse;
  if (use.kind === MentionUseKind.Aliased && isKeptInVar(self, e)) {
    objectUse = { kind: ModuleObjectUseKind.Object };
  } else {
    const useOfObject = findUseOfObject(self, e, owner);
    if (useOfObject === null) return null;
    objectUse = useOfObject;
  }
  return [owner, objectUse];
}

function pushWaysThatPatternReads(self: Resolver, object: ExprId, mentions: Pinned<Vec<ModuleObjectMention>>): void {
  const hir = self.input.hir;
  const owner = findOwner(self, object);
  if (owner === null) return;
  const use = classifyUse(self, object);
  if (use.kind !== MentionUseKind.Destructured) return;
  const pattern = use.value;
  const push = (owner: ModuleObjectOwner, objectUse: ModuleObjectUse): void => {
    mentions.push(new ModuleObjectMention(object, owner, objectUse));
  };
  const workStack = pinned(new Vec<[ModuleObjectOwner, u32]>(64));
  workStack.push([owner, pattern]);
  while (workStack.length > 0) {
    const [owner, pattern] = workStack.pop();
    const kind = hir.pats[pattern].kind;
    if (kind.kind !== PatKindTag.Object) continue;
    const props = kind.value;
    const from = props.start;
    const end = (props.start + props.len) >>> 0;
    for (let i = from; i < end; i++) {
      const prop = patPropIdFrom(i);
      const prop2 = hir.patProps[prop];
      const moduleObject = BuiltinId.ModuleObject as BuiltinId | null;
      const key = prop2.key;
      if (!(key.kind === PropKeyKind.Name && !prop2.isRest && !isInheritedObjectPrototypeMember(self, moduleObject, key.value))) {
        push(owner, { kind: ModuleObjectUseKind.Escaped });
        continue;
      }
      const name = key.value;
      const member = findNamedMember(self, someModuleObject(), name);
      const builtinId = member !== null ? canonicalId(member.id) : null;
      if (builtinId !== null && builtinId === BuiltinId.ModuleObjectParent) {
        push(owner, { kind: ModuleObjectUseKind.Parent });
        workStack.push([ModuleObjectOwner.Related, prop2.value]);
      } else if (builtinId !== null && builtinId === BuiltinId.ModuleObjectChildren) {
        push(owner, { kind: ModuleObjectUseKind.Children });
      }
    }
  }
}

function findWayThatComputedKeyReads(self: Resolver, member: ExprId): [ModuleObjectOwner, ModuleObjectUse] | null {
  const key = fileInMemberKey(self.input.hir, member);
  if (key === null) return null;
  if (key[1].kind !== MemberKeyKind.Computed) return null;
  const object = key[0];
  return holdsMainModule(self, object) && isPlainRead(self, member)
    ? [ModuleObjectOwner.EntryPoint, { kind: ModuleObjectUseKind.Escaped }]
    : null;
}

function holdsMainModule(self: Resolver, object: ExprId): boolean {
  const exprState = resolverState(self, fileInSkipTypeAssertions(self.input.hir, object));
  if (!(exprState.kind === ExprStateKind.Builtin || exprState.kind === ExprStateKind.Held)) return false;
  const canonicalId2 = canonicalId(exprState.value.path.id);
  if (canonicalId2 === BuiltinId.ModuleRequire || canonicalId2 === BuiltinId.Process) return true;
  return false;
}

function findRequireOutOfSight(
  self: Resolver,
  e: ExprId,
  state: ExprState,
  id: BuiltinId | null,
): [ModuleObjectOwner, ModuleObjectUse] | null {
  let isOutOfSight: boolean;
  if (state.kind === ExprStateKind.Unresolved) {
    const holds = findMadeRequire(self, e) !== null && classifyUse(self, e).kind === MentionUseKind.Exposed;
    isOutOfSight = holds && self.input.bound.parentOfExpr(e).kind !== ParentKind.VarInit;
  } else {
    let holds = id === BuiltinId.NodeModuleCreateRequire;
    if (holds) {
      const use = classifyUse(self, e);
      let holds2: boolean;
      switch (use.kind) {
        case MentionUseKind.Called: {
          const call = use.value;
          holds2 = findMadeRequire(self, call) === null;
          break;
        }
        case MentionUseKind.Exposed:
        case MentionUseKind.ReadByComputedKey:
        case MentionUseKind.Destructured:
          holds2 = true;
          break;
        case MentionUseKind.Holder:
        case MentionUseKind.Inspected:
        case MentionUseKind.Aliased:
          holds2 = false;
          break;
      }
      holds = holds2;
    }
    isOutOfSight = holds;
  }
  return isOutOfSight ? [ModuleObjectOwner.EntryPoint, { kind: ModuleObjectUseKind.Escaped }] : null;
}

function mayStorePathOfMainModule(self: Resolver, e: ExprId, id: BuiltinId | null, holdsPath: BuiltinId | null): boolean {
  if (id !== null && id === holdsPath) return !isPlainRead(self, e);
  if (id !== BuiltinId.Bun) return false;
  const use = classifyUse(self, e);
  return use.kind === MentionUseKind.Exposed || use.kind === MentionUseKind.ReadByComputedKey;
}

function pushModuleObjectMentionsAt(
  self: Resolver,
  expr: ExprId,
  holdsPath: BuiltinId | null,
  mentions: Pinned<Vec<ModuleObjectMention>>,
): boolean {
  "use noinline";
  const hir = self.input.hir;
  const state = resolverState(self, expr);
  const builtinId = mentionedId(state);
  const id = builtinId !== null ? canonicalId(builtinId) : null;
  const mayStorePath = mayStorePathOfMainModule(self, expr, id, holdsPath);
  const requireOutOfSight = findRequireOutOfSight(self, expr, state, id);
  if (requireOutOfSight !== null) {
    const [owner, objectUse] = requireOutOfSight;
    mentions.push(new ModuleObjectMention(expr, owner, objectUse));
    return mayStorePath;
  }
  const kind = hir.exprs[expr].kind;
  if (kind.kind === ExprKindTag.This || kind.kind === ExprKindTag.Super) {
    const isEvaluated = state.kind === ExprStateKind.Unresolved;
    const global = findGlobalOutOfSightThrough(self, expr);
    if (isEvaluated && global !== null && leadsToMainModule(global)) {
      const [owner, objectUse] = HOLDER_ESCAPED;
      mentions.push(new ModuleObjectMention(expr, owner, objectUse));
    }
    return mayStorePath;
  }
  const standsForBuiltin = state.kind === ExprStateKind.Builtin || state.kind === ExprStateKind.Held;
  if (!standsForBuiltin && hir.exprs[expr].kind.kind !== ExprKindTag.Index && fileInTypeAssertionOperand(hir, expr) === null)
    return mayStorePath;
  const moduleObjectMention = findModuleObjectMention(self, expr);
  const all: Lasting<[ModuleObjectOwner, ModuleObjectUse][]> = moduleObjectMention !== null ? [moduleObjectMention] : [];
  const readUnderKey = findWayThatComputedKeyReads(self, expr);
  const handedOn = findHolderThatMemberHandsOn(self, expr);
  const moduleObjectOwners: Lasting<[ModuleObjectOwner, ModuleObjectUse][]> = readUnderKey !== null ? [readUnderKey] : [];
  const moduleObjectOwners2: Lasting<[ModuleObjectOwner, ModuleObjectUse][]> = handedOn !== null ? [handedOn] : [];
  for (const [owner, objectUse] of all) mentions.push(new ModuleObjectMention(expr, owner, objectUse));
  for (const [owner, objectUse] of moduleObjectOwners) mentions.push(new ModuleObjectMention(expr, owner, objectUse));
  for (const [owner, objectUse] of moduleObjectOwners2) mentions.push(new ModuleObjectMention(expr, owner, objectUse));
  pushWaysThatPatternReads(self, expr, mentions);
  return mayStorePath;
}

export function collectModuleObjectMentions(self: Resolver): void {
  if (self.input.dialect !== SourceDialect.Program) return;
  const hir = self.input.hir;
  const main = self.input.names.get(atomMain);
  const holdsPath = main !== null ? ownMember(BuiltinId.Bun, main) : null;
  const holdsPath2 = holdsPath !== null ? canonicalId(holdsPath) : null;
  let mayStorePath: boolean = false;
  const mentions = pinned(new Vec<ModuleObjectMention>());
  let foundOrThis = self.foundOrThis.all();
  const isReadOff = (given: ExprId): boolean => findOwner(self, given) !== null || holdsMainModule(self, given);
  if (self.mayHoldMadeRequire || foundOrThis.some(x => isReadOff(x))) {
    const from = self.evaluated[0];
    const end = self.evaluated[1];
    for (let expr = from; expr < end; expr++) {
      while (foundOrThis.length >= 1) {
        const listed = foundOrThis[0];
        const rest = subarray(foundOrThis, 1);
        if (!(exprIdCmp(listed, expr) < 0)) break;
        foundOrThis = rest;
      }
      const holds =
        self.mayHoldMadeRequire || (foundOrThis.length > 0 && foundOrThis[0] === expr) || hir.exprs[expr].kind.kind === ExprKindTag.Index;
      if (holds || fileInTypeAssertionOperand(hir, expr) !== null) {
        const more = pushModuleObjectMentionsAt(self, expr, holdsPath2, mentions);
        mayStorePath ||= more;
      }
    }
  } else {
    for (const expr of foundOrThis) {
      const more = pushModuleObjectMentionsAt(self, expr, holdsPath2, mentions);
      mayStorePath ||= more;
    }
  }
  if (self.exposesOwnModuleObject) {
    mentions.push(new ModuleObjectMention(EXPR_ID_NONE, ModuleObjectOwner.OwnFile, { kind: ModuleObjectUseKind.Object }));
  }
  if (self.exposesOwnRequire) {
    mentions.push(new ModuleObjectMention(EXPR_ID_NONE, ModuleObjectOwner.EntryPoint, { kind: ModuleObjectUseKind.Escaped }));
  }
  self.output.moduleObjectMentions.become(mentions);
  self.output.mayStorePathOfMainModule = mayStorePath;
}
