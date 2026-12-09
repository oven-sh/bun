"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { SourceDialect } from "../resolve.ts";
import { findObjectOnlyHeldBy, isFollowedThroughAStore, isLocalAlias, isLocalAliasFilledByAStore } from "./aliases.ts";
import { STEPS_CLIMBED_WITHOUT_NOTES, mentionedId } from "./mentions.ts";
import { findMemberOf } from "./module-objects.ts";
import { findNamedMember } from "./paths.ts";
import {
  ExprStateKind,
  HolderKind,
  HooksOfInstanceof,
  type ResolvedValue,
  entriesWithin,
  heldValueOf,
  isExported,
  isOfLoader as resolverIsOfLoader,
  isResolved,
  listNamesByVariable,
  state as resolverState,
  valueOf,
} from "./resolver.ts";
import { type Resolver, followsUnlistedNamesOf, holderOf, writesOnFirstOperand } from "./written-members.ts";
import { BuiltinKind, type Platforms, PrototypeKind, Scope } from "../table/entries.ts";
import { IntrinsicKind } from "../table/syntax.ts";
import { BuiltinId, type BuiltinName } from "../../../codegen/aot-builtin-ids.ts";
import {
  MEMBERS_CREATED_IN_SOME_RUNS,
  NAMES_FOUND_ABOVE_PROTOTYPES_LINKED_ANEW,
  canonicalId,
  existsOn,
  lookupEntry,
  ownMember,
} from "../../../codegen/aot-builtin-table.ts";
import { type ControlFlow, ControlFlowKind } from "../../../model/core/ops/control-flow.ts";
import "../../../model/rustc-hash.ts";
import type { SemaAtom } from "../../../sema/atom.ts";
import { ParentKind, type SymbolId } from "../../../sema/bind/index.ts";
import { BindingStability, BindingTag } from "../../../sema/bind/runtime.ts";
import {
  BinOp,
  type CallId,
  type ExprId,
  ExprKindTag,
  type PatId,
  PatKindTag,
  type StmtId,
  StmtKindTag,
  UnOp,
  type VarDeclId,
  exprIdFrom,
  fileInTemplateOf,
} from "../../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../../sema/hir/expr-flags.ts";
import { type FileInInArena, NodeDataKind } from "../../../sema/node.ts";

export const enum MentionUseKind {
  Holder,
  ReadByComputedKey,
  Called,
  Inspected,
  Aliased,
  Destructured,
  Exposed,
}
export type MentionUse =
  | { readonly kind: MentionUseKind.Holder }
  | { readonly kind: MentionUseKind.ReadByComputedKey }
  | { readonly kind: MentionUseKind.Called; readonly value: ExprId }
  | { readonly kind: MentionUseKind.Inspected }
  | { readonly kind: MentionUseKind.Aliased }
  | { readonly kind: MentionUseKind.Destructured; readonly value: PatId }
  | { readonly kind: MentionUseKind.Exposed };

/**
 * The table knows what stands above every prototype object but one above which native code puts an
 * object of the program while the program runs. What lies there gets whoever was asked as `this`.
 * Without a name: a name that no built-in object has.
 */
export function lookupPassesHolderLinkedAnew(
  holder: BuiltinId,
  name: BuiltinName | null,
  dialect: SourceDialect,
  platform: Platforms,
): boolean {
  let object = canonicalId(holder);
  for (;;) {
    const id = name !== null ? ownMember(object, name) : null;
    const own = id !== null && existsOn(id, platform) ? id : null;
    if (own !== null && (dialect !== SourceDialect.Program || !MEMBERS_CREATED_IN_SOME_RUNS.includes(canonicalId(own)))) return false;
    const entry = lookupEntry(object);
    const prototype = entry.prototype;
    switch (prototype.kind) {
      case PrototypeKind.Unknown:
        return entry.kind === BuiltinKind.Prototype;
      case PrototypeKind.Null:
        return false;
      case PrototypeKind.Builtin: {
        const parent = prototype.value;
        object = canonicalId(parent);
        break;
      }
    }
  }
}

function looksAtFirstOperand(builtin: BuiltinId): boolean {
  "use inline";
  if (
    builtin === BuiltinId.ObjectKeys ||
    builtin === BuiltinId.ObjectGetOwnPropertyNames ||
    builtin === BuiltinId.ObjectGetOwnPropertySymbols ||
    builtin === BuiltinId.ReflectOwnKeys
  )
    return true;
  return false;
}

function classifyStmtParent(hir: Pinned<FileInInArena>, node: ExprId, stmt: StmtId): MentionUse {
  const kind = hir.stmts[stmt].kind;
  switch (kind.kind) {
    case StmtKindTag.Expr:
    case StmtKindTag.Switch:
      return { kind: MentionUseKind.Inspected };
    case StmtKindTag.If:
      if (node === kind.test) return { kind: MentionUseKind.Inspected };
      break;
    case StmtKindTag.While:
      if (node === kind.test) return { kind: MentionUseKind.Inspected };
      break;
    case StmtKindTag.DoWhile:
      if (node === kind.test) return { kind: MentionUseKind.Inspected };
      break;
    case StmtKindTag.For: {
      const { test, update } = kind;
      if (node === test || node === update) return { kind: MentionUseKind.Inspected };
      break;
    }
    case StmtKindTag.ForIn:
    case StmtKindTag.With:
      return { kind: MentionUseKind.Exposed };
  }
  return { kind: MentionUseKind.Exposed };
}

export function isHandedToHookOfInstanceofAlone(self: Resolver, e: ExprId): boolean {
  if (self.input.dialect !== SourceDialect.Program || self.input.runsTests) return false;
  const classifyWhereHooksAre = (supposed: HooksOfInstanceof): MentionUse => {
    self.hooksOfInstanceofSupposed = supposed;
    const found = classifyUse(self, e);
    self.hooksOfInstanceofSupposed = HooksOfInstanceof.OnWhatIsNoBuiltin;
    return found;
  };
  return (
    classifyWhereHooksAre(HooksOfInstanceof.Everywhere).kind === MentionUseKind.Exposed &&
    classifyWhereHooksAre(HooksOfInstanceof.Nowhere).kind === MentionUseKind.Inspected
  );
}

function mayHaveHookOfInstanceof(self: Resolver, right: ExprId): boolean {
  switch (self.hooksOfInstanceofSupposed) {
    case HooksOfInstanceof.OnWhatIsNoBuiltin: {
      const right2 = fileInSkipTypeAssertions(self.input.hir, right);
      return !isResolved(self, right2) || isOwnExports(self, right2);
    }
    case HooksOfInstanceof.Nowhere:
      return false;
    default:
      return true;
  }
}

function isOwnExports(self: Resolver, e: ExprId): boolean {
  "use inline";
  const value = valueOf(self, e) ?? heldValueOf(self, e);
  return value !== null && value.path.id === BuiltinId.ModuleObjectExports;
}

/** The outermost operator of a row of `||`, `??` and `&&` that may answer with what `operand` answers. */
export function findEndOfRow(self: Resolver, operand: ExprId): ExprId {
  const { hir, bound } = self.input;
  let node: ExprId = operand;
  const climbed = pinned(new Vec<u32>());
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(node);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    const kind = hir.exprs[parent].kind;
    if (kind.kind === ExprKindTag.Binary) {
      const { op, right } = kind;
      if (op === BinOp.Or || op === BinOp.Nullish) {
      } else if (op === BinOp.And) {
        if (node !== right) break;
      } else {
        break;
      }
    } else {
      break;
    }
    node = parent;
    const end = self.endsOfRows.lookUp(node);
    if (end !== undefined) {
      node = end;
      break;
    }
    climbed.push(node);
  }
  if (climbed.length !== 0) {
    const ends = self.endsOfRows;
    for (const item of climbed.all()) {
      const v = node;
      ends.insert(item, v);
    }
  }
  return node;
}

export function classifyUse(self: Resolver, e: ExprId): MentionUse {
  const input = self.input;
  let node: ExprId = e;
  let steps: u32 = 0;
  for (;;) {
    steps = (steps + 1) >>> 0;
    if (steps % STEPS_CLIMBED_WITHOUT_NOTES === 0) node = findEndOfRow(self, node);
    const parentOfExpr = input.bound.parentOfExpr(node);
    let flow: ControlFlow<MentionUse, ExprId>;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        flow = classifyExprParent(self, e, node, parent);
        break;
      }
      case ParentKind.Stmt: {
        const stmt = parentOfExpr.value;
        flow = { kind: ControlFlowKind.Break, value: classifyStmtParent(input.hir, node, stmt) };
        break;
      }
      case ParentKind.VarInit: {
        const declarator = parentOfExpr.value;
        flow = { kind: ControlFlowKind.Break, value: classifyInitializer(self, e, declarator) };
        break;
      }
      case ParentKind.None:
      case ParentKind.File:
      case ParentKind.ParamDefault:
      case ParentKind.PatPropDefault:
      case ParentKind.PatElemDefault:
      case ParentKind.Prop:
      case ParentKind.MemberInit:
      case ParentKind.FnBody:
      case ParentKind.EnumInit:
      case ParentKind.ClassExtends:
      case ParentKind.ClassDecorator:
      case ParentKind.MemberDecorator:
      case ParentKind.ParamDecorator:
      case ParentKind.Module:
        flow = { kind: ControlFlowKind.Break, value: { kind: MentionUseKind.Exposed } };
        break;
      default:
        flow = { kind: ControlFlowKind.Break, value: { kind: MentionUseKind.Inspected } };
    }
    if (flow.kind === ControlFlowKind.Break) return flow.value;
    node = flow.value;
  }
}

function classifyExprParent(self: Resolver, e: ExprId, node: ExprId, parent: ExprId): ControlFlow<MentionUse, ExprId> {
  const hir = self.input.hir;
  const kind = hir.exprs[parent].kind;
  let mentionUse: MentionUse;
  matched: {
    switch (kind.kind) {
      case ExprKindTag.Binary:
        switch (kind.op) {
          case BinOp.In:
            if (node === kind.right) {
              mentionUse = { kind: MentionUseKind.Exposed };
              break matched;
            }
            break;
          case BinOp.And:
            if (node === kind.left) {
              mentionUse = { kind: MentionUseKind.Inspected };
              break matched;
            }
            return { kind: ControlFlowKind.Continue, value: parent };
          case BinOp.Or:
          case BinOp.Nullish:
            return { kind: ControlFlowKind.Continue, value: parent };
          case BinOp.Comma:
            if (node === kind.right) return { kind: ControlFlowKind.Continue, value: parent };
            break;
          case BinOp.Instanceof: {
            const { left, right } = kind;
            if (node === left && hir.exprs[e].kind.kind !== ExprKindTag.This && mayHaveHookOfInstanceof(self, right)) {
              mentionUse = { kind: MentionUseKind.Exposed };
              break matched;
            }
            break;
          }
        }
        mentionUse = { kind: MentionUseKind.Inspected };
        break matched;
      case ExprKindTag.Cond:
        if (node !== kind.test && isResolved(self, parent)) {
          mentionUse = { kind: MentionUseKind.Aliased };
          break;
        }
        if (node !== kind.test) return { kind: ControlFlowKind.Continue, value: parent };
        mentionUse = { kind: MentionUseKind.Inspected };
        break;
      case ExprKindTag.Dot:
        mentionUse = classifyObject(self, e, node, parent);
        break;
      case ExprKindTag.Index:
        if (node === kind.obj) {
          mentionUse = classifyObject(self, e, node, parent);
          break;
        }
        mentionUse = { kind: MentionUseKind.Inspected };
        break;
      case ExprKindTag.Call: {
        const call = kind.value;
        if (node === hir.calls[call].callee) {
          mentionUse = { kind: MentionUseKind.Called, value: parent };
          break;
        }
        const call2 = kind.value;
        mentionUse = classifyOperand(self, call2, node);
        break;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        if (node === hir.calls[call].callee) {
          mentionUse = { kind: MentionUseKind.Called, value: parent };
          break;
        }
        const call2 = kind.value;
        mentionUse = classifyOperand(self, call2, node);
        break;
      }
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        if (node === hir.calls[call].callee) {
          mentionUse = { kind: MentionUseKind.Called, value: parent };
          break;
        }
        mentionUse = { kind: MentionUseKind.Exposed };
        break;
      }
      case ExprKindTag.Assign:
        if (
          kind.op !== 255 &&
          ((kind.op as BinOp) === BinOp.And || (kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.Nullish)
        ) {
          if (node === kind.target) return { kind: ControlFlowKind.Continue, value: parent };
        }
        if (node === kind.target) {
          mentionUse = { kind: MentionUseKind.Inspected };
          break;
        }
        if (kind.op === 255) {
          const target = kind.target;
          if (fileInSkipTypeAssertions(hir, kind.value) === e && isKeptForUnlistedMembers(self, e, target)) {
            mentionUse = { kind: MentionUseKind.Inspected };
            break;
          }
        }
        if (kind.op === 255) {
          const target = kind.target;
          if (fileInSkipTypeAssertions(hir, kind.value) === e && isKeptToBeReadByName(self, e, target, parent)) {
            mentionUse = { kind: MentionUseKind.Aliased };
            break;
          }
        }
        mentionUse = { kind: MentionUseKind.Exposed };
        break;
      case ExprKindTag.Template:
        if (isTaggedTemplate(self, parent)) {
          mentionUse = { kind: MentionUseKind.Exposed };
          break;
        }
        mentionUse = { kind: MentionUseKind.Inspected };
        break;
      case ExprKindTag.Unary:
        mentionUse = { kind: MentionUseKind.Inspected };
        break;
      case ExprKindTag.Spread:
        mentionUse = { kind: MentionUseKind.Exposed };
        break;
      case ExprKindTag.Missing:
      case ExprKindTag.Ident:
      case ExprKindTag.PrivateIdentifier:
      case ExprKindTag.This:
      case ExprKindTag.Super:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.Array:
      case ExprKindTag.Object:
      case ExprKindTag.Fn:
      case ExprKindTag.Class:
      case ExprKindTag.Await:
      case ExprKindTag.Yield:
      case ExprKindTag.Jsx:
      case ExprKindTag.ImportCall:
      case ExprKindTag.ImportMeta:
      case ExprKindTag.NewTarget:
      case ExprKindTag.JsxText:
        mentionUse = { kind: MentionUseKind.Exposed };
        break;
      default:
        return { kind: ControlFlowKind.Continue, value: parent };
    }
  }
  return { kind: ControlFlowKind.Break, value: mentionUse };
}

/**
 * `(a = process) === null`, `(a = process) == null`, `a = process;`: the store is the only one to `a`, and nothing but
 * `a` has the object from it. Each place that names `a` is a mention of the object by itself.
 */
function isKeptToBeReadByName(self: Resolver, e: ExprId, target: ExprId, assignment: ExprId): boolean {
  const { hir, bound } = self.input;
  const resolvedValue = valueOf(self, e);
  if (!(resolvedValue !== null && isFollowedThroughAStore(self, resolvedValue)) || !isLocalAliasFilledByAStore(self, target)) return false;
  const whole = self.outermostAssertionOf(assignment);
  const isNothing = (other: ExprId): boolean => {
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, other)].kind;
    if (kind.kind === ExprKindTag.Null) return true;
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void) {
      const operand = kind.operand;
      if (hir.exprs[operand].kind.kind === ExprKindTag.Number) return true;
      return false;
    }
    return false;
  };
  const parentOfExpr = bound.parentOfExpr(whole);
  if (parentOfExpr.kind === ParentKind.Stmt) {
    const statement = parentOfExpr.value;
    if (hir.stmts[statement].kind.kind === StmtKindTag.Expr) return true;
    return false;
  }
  if (parentOfExpr.kind === ParentKind.Expr) {
    const user = parentOfExpr.value;
    const kind = hir.exprs[user].kind;
    if (
      kind.kind === ExprKindTag.Binary &&
      (kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEqEq || kind.op === BinOp.EqEq || kind.op === BinOp.NotEq)
    ) {
      const left = kind.left;
      const right = kind.right;
      return isNothing(left === whole ? right : left);
    }
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) return kind.left === whole;
    return false;
  }
  return false;
}

function isKeptForUnlistedMembers(self: Resolver, e: ExprId, target: ExprId): boolean {
  const input = self.input;
  const object = valueOf(self, e);
  if (object === null) return false;
  const binding = input.bound.binding(target);
  if (binding.kind !== BindingTag.Symbol) return false;
  const variable = binding.value;
  const id = canonicalId(object.path.id);
  const entry = lookupEntry(id);
  const listsMembers =
    object.kind === HolderKind.Object &&
    entry.scope === Scope.Realm &&
    (entry.kind === BuiltinKind.Namespace || entry.kind === BuiltinKind.Prototype);
  const holds =
    input.dialect !== SourceDialect.Program ||
    !listsMembers ||
    followsUnlistedNamesOf(id) ||
    input.hir.exprs[target].kind.kind !== ExprKindTag.Ident;
  if (holds || !isFilledByStoresInSight(self, variable)) return false;
  const known = self.keptVariables.get([variable, id]);
  if (known !== null) return known;
  const isKept = standsOnlyInFrontOfUnlistedNames(self, variable, object);
  self.keptVariables.insert([variable, id], isKept);
  return isKept;
}

function standsOnlyInFrontOfUnlistedNames(self: Resolver, variable: SymbolId, object: ResolvedValue): boolean {
  const bound = self.input.bound;
  let every = bound.storesTo(variable).every(x => storesObject(self, x.target, object));
  if (every) {
    self.namesByVariable ??= listNamesByVariable(self.input);
    const namesByVariable = self.namesByVariable;
    const names = entriesWithin(namesByVariable.all(), [variable, (variable + 1) >>> 0]);
    every = names.every(([, name]) => {
      return (
        bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: name }) === null &&
        (bound.isStoreTarget(name) || isAskedForUnlistedMember(self, name, object))
      );
    });
  }
  return every;
}

function isFilledByStoresInSight(self: Resolver, variable: SymbolId): boolean {
  const bound = self.input.bound;
  return (
    bound.bindingStability(variable) === BindingStability.Stored &&
    bound.initializingDeclaration(variable) === null &&
    !isExported(self, variable)
  );
}

function storesObject(self: Resolver, target: ExprId, object: ResolvedValue): boolean {
  const parentOfExpr = self.input.bound.parentOfExpr(target);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const assignment = parentOfExpr.value;
  const kind = self.input.hir.exprs[assignment].kind;
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return false;
  const { target: storedTo, value } = kind;
  const isSameObject = (value: ResolvedValue): boolean =>
    value.kind === object.kind && canonicalId(value.path.id) === canonicalId(object.path.id);
  return (
    storedTo === target &&
    isSomeAnd(valueOf(self, value), valueOf2 => isSameObject(valueOf2)) &&
    isAskedForUnlistedMember(self, assignment, object)
  );
}

function isAskedForUnlistedMember(self: Resolver, holder: ExprId, object: ResolvedValue): boolean {
  const { hir, bound } = self.input;
  const holder2 = self.outermostAssertionOf(holder);
  const parentOfExpr = bound.parentOfExpr(holder2);
  if (parentOfExpr.kind !== ParentKind.Expr) {
    if (parentOfExpr.kind === ParentKind.Stmt) {
      const statement = parentOfExpr.value;
      if (hir.stmts[statement].kind.kind === StmtKindTag.Expr) return true;
      return false;
    }
    return false;
  }
  const member = parentOfExpr.value;
  const key = fileInMemberKey(hir, member);
  if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return false;
  const asked = key[0];
  const name = getValueOfMemberKey(key[1]);
  return (
    asked === holder2 &&
    !isInheritedObjectPrototypeMember(self, object.path.id, name) &&
    !mayBeAnsweredByAccessorAbove(self, object.path.id, name) &&
    !isDeleted(self, member) &&
    !isCallee(self, self.outermostAssertionOf(member)) &&
    findNamedMember(self, object, name) === null
  );
}

function classifyOperand(self: Resolver, call: CallId, operand: ExprId): MentionUse {
  const hir = self.input.hir;
  const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
  const range = hir.calls[call].args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  const isFirst = rangeFrom < to && exprIdFrom(ids[rangeFrom]) === operand;
  if (isFirst && self.input.runsTests && isReceiverOfOwnMethod(self, operand, callee)) return { kind: MentionUseKind.Inspected };
  const builtin = mentionedId(resolverState(self, callee));
  if (builtin === null) return { kind: MentionUseKind.Exposed };
  const builtin2 = canonicalId(builtin);
  if (isFirst && looksAtFirstOperand(builtin2)) return { kind: MentionUseKind.Inspected };
  if (
    isFirst &&
    self.input.runsTests &&
    writesOnFirstOperand(builtin2) &&
    !isOfLoader(self, operand) &&
    !self.exposesFirstOperand(call, operand, builtin2)
  ) {
    return { kind: MentionUseKind.Inspected };
  }
  return { kind: MentionUseKind.Exposed };
}

function isOfLoader(self: Resolver, object: ExprId): boolean {
  const object2 = fileInSkipTypeAssertions(self.input.hir, object);
  const id = mentionedId(resolverState(self, object2));
  return id === null || resolverIsOfLoader(id);
}

function isReceiverOfOwnMethod(self: Resolver, operand: ExprId, callee: ExprId): boolean {
  const hir = self.input.hir;
  const takesReceiver = handsFunctionOn(self, callee);
  const key = fileInMemberKey(hir, callee);
  if (!(key !== null && takesReceiver)) return false;
  const function_ = key[0];
  const function2 = mentionedId(resolverState(self, fileInSkipTypeAssertions(hir, function_)));
  if (function2 === null) return false;
  const holder = lookupEntry(canonicalId(function2)).holder;
  const object = valueOf(self, operand) ?? heldValueOf(self, operand);
  return object !== null && holder !== null && canonicalId(holder) === canonicalId(object.path.id);
}

function classifyObject(self: Resolver, e: ExprId, node: ExprId, member: ExprId): MentionUse {
  const hir = self.input.hir;
  if (fileInSkipTypeAssertions(hir, node) !== e) return { kind: MentionUseKind.Exposed };
  if (isDeleted(self, member) || handsFunctionOn(self, member)) return { kind: MentionUseKind.Exposed };
  if (!isResolved(self, member) && isCallee(self, member)) return { kind: MentionUseKind.Exposed };
  const object = mentionedId(resolverState(self, e));
  const key = fileInMemberKey(hir, member);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const name = getValueOfMemberKey(key[1]);
    if (isInheritedObjectPrototypeMember(self, object, name)) return { kind: MentionUseKind.Exposed };
  }
  if (key !== null && (key[1].kind === MemberKeyKind.Name || key[1].kind === MemberKeyKind.PrivateName)) {
    return { kind: MentionUseKind.Holder };
  }
  if (key !== null && key[1].kind === MemberKeyKind.Computed && isResolved(self, member)) return { kind: MentionUseKind.Holder };
  if (key !== null && key[1].kind === MemberKeyKind.Computed) return { kind: MentionUseKind.ReadByComputedKey };
  return { kind: MentionUseKind.Exposed };
}

export function isInheritedObjectPrototypeMember(self: Resolver, object: BuiltinId | null, name: SemaAtom): boolean {
  const name2 = self.input.names.get(name);
  if (name2 === null) return false;
  const holdsMemberItself = object !== null && ownMember(holderOf(object), name2) !== null;
  return ownMember(BuiltinId.ObjectPrototype, name2) !== null && !holdsMemberItself;
}

/**
 * Whether the language looks above `object` here: for a name that neither it nor the built-in
 * objects above it have, or for what makes a text, a number or a key of it.
 */
export function isHandedToCodeLaidAbove(self: Resolver, e: ExprId, object: BuiltinId): boolean {
  const { hir, bound } = self.input;
  const holder = holderOf(object);
  const input = self.input;
  if (!lookupPassesHolderLinkedAnew(holder, null, input.dialect, input.platform)) return false;
  let node: ExprId = e;
  let steps: u32 = 0;
  for (;;) {
    steps = (steps + 1) >>> 0;
    if (steps % STEPS_CLIMBED_WITHOUT_NOTES === 0) node = findEndOfRow(self, node);
    const parentOfExpr = bound.parentOfExpr(node);
    let parent: ExprId;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr:
        parent = parentOfExpr.value;
        break;
      case ParentKind.PropKey:
      case ParentKind.MethodKey:
      case ParentKind.PatKey:
      case ParentKind.MemberKey:
        return true;
      default:
        return false;
    }
    const kind = hir.exprs[parent].kind;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Binary:
          switch (kind.op) {
            case BinOp.EqEqEq:
            case BinOp.NotEqEq:
              return false;
            case BinOp.And: {
              const left = kind.left;
              if (node === left) return false;
              break matched;
            }
            case BinOp.Comma: {
              const left = kind.left;
              if (node === left) return false;
              break matched;
            }
            case BinOp.Instanceof: {
              const left = kind.left;
              return node !== left;
            }
            case BinOp.In: {
              const left = kind.left;
              return node === left;
            }
            case BinOp.Or:
            case BinOp.Nullish:
              break matched;
            default:
              return true;
          }
          return false;
        case ExprKindTag.Template:
          return true;
        case ExprKindTag.Unary: {
          const op = kind.op;
          return !(op === UnOp.Not || op === UnOp.Typeof || op === UnOp.Void || op === UnOp.Delete);
        }
        case ExprKindTag.Assign:
          if (kind.op !== 255) {
            const op = kind.op as BinOp;
            const target = kind.target;
            if (node === target) return !(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish);
          }
          return false;
        case ExprKindTag.Cond: {
          const test = kind.test;
          if (node === test) return false;
          break matched;
        }
        case ExprKindTag.As:
        case ExprKindTag.Satisfies:
        case ExprKindTag.AsConst:
        case ExprKindTag.NonNull:
          break matched;
        case ExprKindTag.Index: {
          const obj = kind.obj;
          if (node !== obj) return true;
          break;
        }
        case ExprKindTag.Dot:
          break;
        default:
          return false;
      }
      const key = fileInMemberKey(hir, parent);
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const name = getValueOfMemberKey(key[1]);
        return mayBeAnsweredByAccessorAbove(self, object, name);
      }
      return false;
    }
    node = parent;
  }
}

export function mayBeAnsweredByAccessorAbove(self: Resolver, object: BuiltinId, name: SemaAtom): boolean {
  return lookupPassesHolderLinkedAnew(holderOf(object), self.input.names.get(name), self.input.dialect, self.input.platform);
}

export function standsBelowPrototypeLinkedAnew(self: Resolver, object: BuiltinId): boolean {
  const input = self.input;
  return lookupPassesHolderLinkedAnew(holderOf(object), null, input.dialect, input.platform);
}

export function isInheritedFromNodeEvents(self: Resolver, object: BuiltinId, name: SemaAtom): boolean {
  "use inline";
  const listed = self.input.names.get(name);
  return listed !== null && NAMES_FOUND_ABOVE_PROTOTYPES_LINKED_ANEW.includes(listed) && mayBeAnsweredByAccessorAbove(self, object, name);
}

export function isAskedForMemberOfNodeEvents(self: Resolver, e: ExprId, object: BuiltinId): boolean {
  const member = findMemberOf(self, e);
  const key = member !== null ? fileInMemberKey(self.input.hir, member) : null;
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const name = getValueOfMemberKey(key[1]);
    if (isInheritedFromNodeEvents(self, object, name)) return true;
  }
  return false;
}

function handsFunctionOn(self: Resolver, member: ExprId): boolean {
  const state = resolverState(self, member);
  if (state.kind === ExprStateKind.Intrinsic && (state.value.kind === IntrinsicKind.Call || state.value.kind === IntrinsicKind.Apply))
    return true;
  const id = mentionedId(state);
  const builtinId = id !== null ? canonicalId(id) : null;
  if (
    builtinId !== null &&
    (builtinId === BuiltinId.FunctionPrototypeApply ||
      builtinId === BuiltinId.FunctionPrototypeBind ||
      builtinId === BuiltinId.FunctionPrototypeCall)
  )
    return true;
  return false;
}

export function isDeleted(self: Resolver, member: ExprId): boolean {
  const hir = self.input.hir;
  let node: ExprId = member;
  for (;;) {
    const parentOfExpr = self.input.bound.parentOfExpr(node);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    const kind = hir.exprs[parent].kind;
    switch (kind.kind) {
      case ExprKindTag.As:
      case ExprKindTag.Satisfies:
      case ExprKindTag.AsConst:
      case ExprKindTag.NonNull:
        node = parent;
        break;
      case ExprKindTag.Unary:
        return kind.op === UnOp.Delete;
      default:
        return false;
    }
  }
  return false;
}

function isCallee(self: Resolver, function_: ExprId): boolean {
  const hir = self.input.hir;
  const parentOfExpr = self.input.bound.parentOfExpr(function_);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const parent = parentOfExpr.value;
  const kind = hir.exprs[parent].kind;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.TaggedTemplate)) return false;
  const call = kind.value;
  return hir.calls[call].callee === function_;
}

function isTaggedTemplate(self: Resolver, template: ExprId): boolean {
  const hir = self.input.hir;
  const parentOfExpr = self.input.bound.parentOfExpr(template);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const parent = parentOfExpr.value;
  const kind = hir.exprs[parent].kind;
  if (kind.kind !== ExprKindTag.TaggedTemplate) return false;
  const call = kind.value;
  return fileInTemplateOf(hir, call) === template;
}

function endsRowOfTests(self: Resolver, row: ExprId, e: ExprId): boolean {
  const hir = self.input.hir;
  let last: ExprId = fileInSkipTypeAssertions(hir, row);
  for (;;) {
    const kind = hir.exprs[last].kind;
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.And)) break;
    last = fileInSkipTypeAssertions(hir, kind.right);
  }
  return last === e && last !== fileInSkipTypeAssertions(hir, row);
}

function classifyInitializer(self: Resolver, e: ExprId, declarator: VarDeclId): MentionUse {
  const hir = self.input.hir;
  const declaration = hir.varDecls[declarator];
  const isWholeInitializer = fileInSkipTypeAssertions(hir, declaration.init) === e;
  switch (hir.pats[declaration.pat].kind.kind) {
    case PatKindTag.Ident:
      if (isWholeInitializer && isLocalAlias(self, declaration.pat) && heldValueOf(self, e) === null) {
        return { kind: MentionUseKind.Aliased };
      }
      if (
        isLocalAlias(self, declaration.pat) &&
        findObjectOnlyHeldBy(self, declaration.init) !== null &&
        (isWholeInitializer || (heldValueOf(self, e) === null && endsRowOfTests(self, declaration.init, e)))
      ) {
        return { kind: MentionUseKind.Aliased };
      }
      return { kind: MentionUseKind.Exposed };
    case PatKindTag.Object:
      if (isWholeInitializer && hir.exprs[e].kind.kind !== ExprKindTag.Cond) {
        return { kind: MentionUseKind.Destructured, value: declaration.pat };
      }
      return { kind: MentionUseKind.Exposed };
    case PatKindTag.Array:
    case PatKindTag.Missing:
      return { kind: MentionUseKind.Exposed };
  }
}
