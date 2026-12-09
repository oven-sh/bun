"use on demand";
"use among threads";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { numberFract, numberIsSignNegative } from "../../../../rust/formatting.ts";
import { ThrownUsize, allFrom, anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { SourceDialect } from "../resolve.ts";
import { isLocalAlias } from "./aliases.ts";
import { constantText } from "./evaluated-text.ts";
import {
  type MentionUse,
  MentionUseKind,
  classifyUse,
  isAskedForMemberOfNodeEvents,
  isDeleted,
  isHandedToCodeLaidAbove,
  isHandedToHookOfInstanceofAlone,
  isInheritedFromNodeEvents,
  isInheritedObjectPrototypeMember,
  mayBeAnsweredByAccessorAbove,
  standsBelowPrototypeLinkedAnew,
} from "./mention-use.ts";
import {
  isFunctionThatLoaderCalls,
  isModuleCache,
  isTableOfLoaders,
  noteHolderOfLoaderFunctionsOutOfSight,
  noteUseOfFunctionThatLoaderCalls,
  noteUseOfModuleCache,
  noteUseOfTableOfLoaders,
  resolverIsStoredTo,
} from "./module-cache.ts";
import { findMadeRequire, findMemberOf } from "./module-objects.ts";
import { exposeCommonjsVariable } from "./module-values.ts";
import { findGlobal, findMember, findNamedMember, resolveGlobalPath } from "./paths.ts";
import {
  type ExprState,
  ExprStateKind,
  FunctionsReadingThis,
  ResolvedValue,
  entriesWithin,
  evaluatesText,
  heldValueOf,
  knownSet,
  listNamesByVariable,
  state as resolverState,
  valueOf,
} from "./resolver.ts";
import { MOST_VARIABLES_FOLLOWED, asksForSymbolThatHostIgnores, findConstantThatKeyIs, noteNamesOfPath } from "./unnamed-uses.ts";
import { type Resolver, holderOf } from "./written-members.ts";
import { ROADS_TO_NAMESPACES_HANDS_ON_BUILTIN, holdsNameOfMemberWithCode, isEvaluator } from "../runtime-uses.ts";
import {
  BUILTIN_FLAGS_IS_GLOBAL_OBJECT,
  BuiltinKind,
  type CallsForTexts,
  PrototypeKind,
  type QuietCall,
  Scope,
  type WrittenOperand,
  WrittenOperandKind,
} from "../table/entries.ts";
import { type Intrinsic, IntrinsicKind } from "../table/syntax.ts";
import { split } from "../../../bun-core/string/immutable.ts";
import { BuiltinId, type BuiltinName } from "../../../codegen/aot-builtin-ids.ts";
import {
  ENTRIES_HANDING_OUT_WHAT_LIES_UNDER_KEYS,
  ENTRIES_THAT_HAND_OUT_THE_GLOBAL_OBJECT,
  ENTRIES_THAT_MAY_ANSWER_RECEIVER,
  OPERANDS_CALLED_WITH_RECEIVER,
  canonicalId,
  hasFlag,
  isLocked,
  lookupEntry,
  members as aotBuiltinTableMembers,
  ownMember,
} from "../../../codegen/aot-builtin-table.ts";
import "../../../model/rustc-hash.ts";
import { KNOWN_get, KNOWN_set, KNOWN_value, type SemaAtom } from "../../../sema/atom.ts";
import { MetadataReferenceKind, entityNames } from "../../../sema/bind/decorator-metadata.ts";
import { DeclKind, FnOwnerKind, ParentKind, PatParentKind } from "../../../sema/bind/index.ts";
import {
  BindingStability,
  BindingTag,
  type ImplicitReference,
  type ImplicitReferenceKind,
  ImplicitReferenceKindTag,
  equalsImplicitReferenceKind,
} from "../../../sema/bind/runtime.ts";
import { type Constant, ConstantKind, FoldedValueKind } from "../../../sema/fold.ts";
import {
  BinOp,
  type CallId,
  type ExprId,
  ExprKindTag,
  FnBodyKind,
  type FnId,
  FnKind,
  type PatId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  exprIdFrom,
  exprIdIsSome,
  patPropIdFrom,
  propIdFrom,
} from "../../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../../sema/hir/expr-flags.ts";
import { type ImportSiteKind, ImportSiteKindTag } from "../../../sema/import-sites.ts";
import type { FileInInArena } from "../../../sema/node.ts";

export const enum WhoseThisKind {
  OfFunction,
  OfFileOrMember,
  Unknown,
}
export type WhoseThis =
  | { readonly kind: WhoseThisKind.OfFunction; readonly value: FnId }
  | { readonly kind: WhoseThisKind.OfFileOrMember }
  | { readonly kind: WhoseThisKind.Unknown };

/** A climb from an expression that is longer than this notes where it came. */
export const STEPS_CLIMBED_WITHOUT_NOTES: u32 = 32;

export function exposeIn(called: Pinned<Vec<BuiltinId>>, exposed: Pinned<Vec<BuiltinId>>, id: BuiltinId): void {
  called.push(id);
  if (makesRequire(id)) called.push(BuiltinId.ModuleRequire);
  if (hasFlag(id, BUILTIN_FLAGS_IS_GLOBAL_OBJECT)) {
    exposed.push(BuiltinId.GlobalThis);
    return;
  }
  if (exposesMembers(id)) exposed.push(id);
}

export function keepsWhatIsLaidOverIt(id: BuiltinId): boolean {
  "use inline";
  const entry = lookupEntry(canonicalId(id));
  return entry.kind !== BuiltinKind.Accessor && entry.scope === Scope.Realm;
}

function exposesMembers(id: BuiltinId): boolean {
  const members = aotBuiltinTableMembers(id);
  const kind = lookupEntry(id).kind;
  if (kind === BuiltinKind.Function || kind === BuiltinKind.Method)
    return members.some(x => lookupEntry(x).kind !== BuiltinKind.DataProperty || aotBuiltinTableMembers(x).length !== 0);
  return members.length !== 0;
}

const EVENTS_THAT_NATIVE_CODE_DISPATCHES_ON_GLOBAL_OBJECT: [Bytes, Bytes, Bytes] = [
  letters("error"),
  letters("message"),
  letters("messageerror"),
];

function handsOutGlobalObject(id: BuiltinId): boolean {
  return ENTRIES_THAT_HAND_OUT_THE_GLOBAL_OBJECT.includes(canonicalId(id));
}

function isMethodThatHandsOutGlobalObject(id: BuiltinId): boolean {
  const holder = lookupEntry(canonicalId(id)).holder;
  return handsOutGlobalObject(id) && holder !== null && lookupEntry(holder).kind === BuiltinKind.Prototype;
}

function findsMethodThatHandsOutGlobalObject(holder: BuiltinId, name: BuiltinName | null): boolean {
  let object = canonicalId(holder);
  for (;;) {
    if (aotBuiltinTableMembers(object).some(x => (name === null || lookupEntry(x).name === name) && isMethodThatHandsOutGlobalObject(x)))
      return true;
    const prototype = lookupEntry(object).prototype;
    if (prototype.kind === PrototypeKind.Builtin) {
      const parent = prototype.value;
      object = canonicalId(parent);
    } else {
      return false;
    }
  }
}

function addsListener(id: BuiltinId): boolean {
  "use inline";
  const canonicalId2 = canonicalId(id);
  if (canonicalId2 === BuiltinId.AddEventListener || canonicalId2 === BuiltinId.EventTargetPrototypeAddEventListener) return true;
  return false;
}

function makesRequire(id: BuiltinId): boolean {
  return canonicalId(id) === BuiltinId.NodeModuleCreateRequire;
}

export function mentionedId(state: ExprState): BuiltinId | null {
  let intrinsic: Intrinsic;
  switch (state.kind) {
    case ExprStateKind.Builtin:
      return state.value.path.id;
    case ExprStateKind.Held:
      return state.value.path.id;
    case ExprStateKind.Intrinsic:
      intrinsic = state.value;
      break;
    case ExprStateKind.Unvisited:
    case ExprStateKind.InProgress:
    case ExprStateKind.NotEvaluated:
    case ExprStateKind.Unresolved:
    case ExprStateKind.DynamicGlobal:
      return null;
  }
  if (
    intrinsic.kind === IntrinsicKind.Builtin ||
    intrinsic.kind === IntrinsicKind.Construct ||
    intrinsic.kind === IntrinsicKind.IsHolderWithoutAddedNames ||
    intrinsic.kind === IntrinsicKind.NativeBinding
  ) {
    return intrinsic.value;
  }
  return null;
}

function implicitReferencePath(hir: Pinned<FileInInArena>, reference: ImplicitReference): Vec<SemaAtom> {
  const kind = reference.kind;
  if (kind.kind === ImplicitReferenceKindTag.DecoratorMetadata && kind.value.kind === MetadataReferenceKind.TypeName) {
    const node = kind.value.value;
    const names = entityNames(hir, node);
    const range = names.range();
    const all = hir.names;
    const [from, to] = range;
    const vec = pinned(new Vec<u32>(64));
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) vec.push(all[i].text);
    return vec.moved();
  }
  const vec = pinned(new Vec<u32>(64));
  vec.push(reference.name);
  return vec.moved();
}

export function collectExportedSymbols(self: Resolver): void {
  if (self.facts !== null) return;
  const input = self.input;
  const end = input.hir.exportSpecs.length;
  const all = input.bound.runtime.implicitReferences();
  for (let binding = 0; binding < end; binding++) {
    const export_ = input.hir.exports[input.hir.exportSpecs[binding].export_];
    if (!(!export_.hasModuleSpecifier && !export_.typeOnly && !input.hir.exportSpecs[binding].typeOnly)) continue;
    const inputBinding = input.bound.exportedBinding(binding);
    if (inputBinding.kind === BindingTag.Symbol) {
      const symbol = inputBinding.value;
      self.exportedSymbols.insert(symbol);
    }
  }
  for (const item of all) {
    const binding = item.binding;
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      self.exportedSymbols.insert(symbol);
    }
  }
}

function noteNamesOfJsxPaths(self: Resolver): void {
  const input = self.input;
  const [factory, fragment] = input.bound.runtime.jsxPaths();
  const all: Lasting<[ImplicitReferenceKind, u32 | null][]> = [
    [{ kind: ImplicitReferenceKindTag.JsxFactory }, factory],
    [{ kind: ImplicitReferenceKindTag.JsxFragment }, fragment],
  ];
  for (const [kind, written] of all) {
    const implicitReferences = input.bound.runtime.implicitReferences();
    if (written === null) continue;
    if (!implicitReferences.some(x => equalsImplicitReferenceKind(x.kind, kind))) continue;
    const names = split(input.atoms.bytes(written), letters("."));
    const path = pinned(new Vec<u32>(64));
    for (let next = names.iteratorNext(); next !== null; next = names.iteratorNext()) path.push(input.atoms.intern(next));
    noteNamesOfPath(self, path.all());
  }
}

export function visitImplicitReferences(self: Resolver): void {
  const input = self.input;
  noteNamesOfJsxPaths(self);
  for (const reference of input.bound.runtime.implicitReferences()) {
    const binding = reference.binding;
    switch (binding.kind) {
      case BindingTag.Free: {
        const path = pinned(implicitReferencePath(input.hir, reference));
        const globalPath = resolveGlobalPath(self, path.all());
        if (globalPath.kind === ExprStateKind.Builtin) resolverExpose(self, globalPath.value.path.id);
        break;
      }
      case BindingTag.CommonJs: {
        const variable = binding.value;
        exposeCommonjsVariable(self, variable);
        break;
      }
      case BindingTag.Symbol:
      case BindingTag.Arguments:
        break;
    }
  }
}

export function mention(self: Resolver, id: BuiltinId): void {
  "use inline";
  self.output.getsAtEntriesOfModuleCache ||= isModuleCache(id);
  self.output.mentionsTextEvaluatorIndirectly ||= evaluatesText(id);
  self.output.mentioned.push(id);
}

/**
 * Nothing of the program stands above the object until node:events is loaded. Its text is told
 * what the files of the program do, and exposes the object there.
 */
function handToCodeLaidAbove(self: Resolver, id: BuiltinId, isHanded: boolean): void {
  "use inline";
  switch (self.input.dialect) {
    case SourceDialect.Program:
      self.output.processReachesCodeOnItsPrototypes ||= isHanded;
      return;
    default:
      if (isHanded) {
        resolverExpose(self, id);
        return;
      }
      return;
  }
}

export function resolverExpose(self: Resolver, id: BuiltinId): void {
  if (self.input.dialect === SourceDialect.Program)
    self.output.roadsToNamespaces = self.output.roadsToNamespaces | ROADS_TO_NAMESPACES_HANDS_ON_BUILTIN;
  noteEscapedObject(self, id);
  exposeIn(self.output.called, self.output.exposed, id);
}

function noteEscapedObject(self: Resolver, id: BuiltinId): void {
  "use inline";
  if (holdsNameOfMemberWithCode(id)) self.output.escapedObjects.push(canonicalId(id));
}

export function mayBeGlobalObject(self: Resolver, this_: ExprId): boolean {
  const hir = self.input.hir;
  const isStrict = hir.isStrict && (hir.knownEvaluations !== null ? hir.knownEvaluations.all() : []).length === 0;
  if (isStrict || self.input.dialect !== SourceDialect.Program) return false;
  const whoseThis = findWhoseThis(self, this_);
  switch (whoseThis.kind) {
    case WhoseThisKind.OfFunction: {
      const function_ = whoseThis.value;
      return !hir.fns[function_].isStrict;
    }
    case WhoseThisKind.OfFileOrMember:
      return false;
    case WhoseThisKind.Unknown:
      return !hir.isStrict;
  }
}

function findWhoseThis(self: Resolver, this_: ExprId): WhoseThis {
  const climbed = pinned(new Vec<u32>());
  const found = climbToWhoseThis(self, this_, climbed);
  if (climbed.length !== 0) {
    const answers = self.whoseThisIsBelow;
    for (const item of climbed.all()) answers.insert(item, found);
  }
  return found;
}

/** Adds to `climbed` what a later climb need not climb again. */
function climbToWhoseThis(self: Resolver, this_: ExprId, climbed: Pinned<Vec<ExprId>>): WhoseThis {
  const { hir, bound } = self.input;
  let parent = bound.parentOfExpr(this_);
  let steps: u32 = 0;
  for (;;) {
    const parent2 = parent;
    let function_: FnId;
    matched: {
      let property: PropId;
      switch (parent2.kind) {
        case ParentKind.Expr: {
          const user = parent2.value;
          steps = (steps + 1) >>> 0;
          if (steps > STEPS_CLIMBED_WITHOUT_NOTES) {
            const finish = self.whoseThisIsBelow.lookUp(user);
            if (finish !== undefined) return finish;
            climbed.push(user);
          }
          parent = bound.parentOfExpr(user);
          continue;
        }
        case ParentKind.Stmt: {
          const user = parent2.value;
          parent = bound.parentOfStmt(user);
          continue;
        }
        case ParentKind.VarInit: {
          const declaration = parent2.value;
          parent = bound.parentOfStmt(bound.varStmt[declaration]);
          continue;
        }
        case ParentKind.Case: {
          const case_ = parent2.value;
          parent = bound.parentOfStmt(bound.caseStmt[case_]);
          continue;
        }
        case ParentKind.Prop:
          property = parent2.value;
          break;
        case ParentKind.PropKey:
          property = parent2.value;
          break;
        case ParentKind.MethodKey:
          property = parent2.value;
          break;
        case ParentKind.FnBody:
          function_ = parent2.value;
          break matched;
        case ParentKind.ParamDefault: {
          const parameter = parent2.value;
          function_ = bound.paramFn[parameter];
          break matched;
        }
        case ParentKind.None:
        case ParentKind.File:
        case ParentKind.MemberInit:
          return { kind: WhoseThisKind.OfFileOrMember };
        default:
          return { kind: WhoseThisKind.Unknown };
      }
      parent = bound.parentOfExpr(bound.propOwner[property]);
      continue;
    }
    const kind = hir.fns[function_].kind;
    const owner = bound.fns[function_].owner;
    if (kind === FnKind.Arrow && owner.kind === FnOwnerKind.Expr) {
      const written = owner.value;
      parent = bound.parentOfExpr(written);
    } else {
      if (kind === FnKind.Arrow) return { kind: WhoseThisKind.Unknown };
      return { kind: WhoseThisKind.OfFunction, value: function_ };
    }
  }
}

function readsThis(self: Resolver, function_: FnId): boolean {
  if (self.functionsReadingThis === null) {
    const hir = self.input.hir;
    const reading = FunctionsReadingThis.default();
    const end = hir.exprs.length;
    for (let expr = 0; expr < end; expr++) {
      const kind = hir.exprs[expr].kind;
      if (!(kind.kind === ExprKindTag.This || kind.kind === ExprKindTag.Super || kind.kind === ExprKindTag.Jsx)) continue;
      const whoseThis = findWhoseThis(self, expr);
      switch (whoseThis.kind) {
        case WhoseThisKind.OfFunction: {
          const owner = whoseThis.value;
          reading.found.insert(owner);
          break;
        }
        case WhoseThisKind.OfFileOrMember:
          break;
        case WhoseThisKind.Unknown:
          reading.isAnyThisOfNobodyKnown = true;
          break;
      }
    }
    self.functionsReadingThis = reading;
  }
  const reading = self.functionsReadingThis;
  if (reading.isAnyThisOfNobodyKnown) return true;
  return reading.found.has(function_);
}

function mayAnswerWhatReadsThis(self: Resolver, getter: ExprId): boolean {
  const hir = self.input.hir;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, getter)].kind;
  if (kind.kind === ExprKindTag.Fn) {
    const function_ = kind.value;
    const body = hir.fns[function_].body;
    if (body.kind === FnBodyKind.Expr) {
      const answer = body.value;
      return mayReadThis(self, answer);
    }
    return true;
  }
  return true;
}

export function mayReadThis(self: Resolver, operand: ExprId): boolean {
  return mayReadThisBehindConstants(self, operand, 0);
}

function mayReadThisBehindConstants(self: Resolver, operand: ExprId, followed: u32): boolean {
  const { hir, bound } = self.input;
  const operand2 = fileInSkipTypeAssertions(hir, operand);
  const kind = hir.exprs[operand2].kind;
  switch (kind.kind) {
    case ExprKindTag.Fn: {
      const function_ = kind.value;
      return hir.fns[function_].kind !== FnKind.Arrow && readsThis(self, function_);
    }
    case ExprKindTag.Ident: {
      const binding = bound.binding(operand2);
      if (binding.kind !== BindingTag.Symbol) return !foldsToPrimitive(self, operand2);
      const name = binding.value;
      const isBoundForGood = bound.bindingStability(name) === BindingStability.Stable;
      const decls = bound.symbol(name).decls;
      const item = decls.length === 1 ? decls[0] : null;
      if (decls.length === 1 && item !== null && item.kind === DeclKind.Fn) {
        const function_ = item.value;
        if (isBoundForGood) return readsThis(self, function_);
      }
      const declsItem = decls.length === 1 ? decls[0] : null;
      if (decls.length === 1 && declsItem !== null && declsItem.kind === DeclKind.Var) {
        const pattern = declsItem.value;
        if (isBoundForGood && followed < MOST_VARIABLES_FOLLOWED) {
          const item = bound.patParent[pattern];
          if (item.kind === PatParentKind.Var) {
            const declaration = item.value;
            if (exprIdIsSome(hir.varDecls[declaration].init)) {
              const initializer = hir.varDecls[declaration].init;
              return mayReadThisBehindConstants(self, initializer, (followed + 1) >>> 0);
            }
          }
          return true;
        }
      }
      return true;
    }
    case ExprKindTag.Object:
    case ExprKindTag.Array:
    case ExprKindTag.Class:
    case ExprKindTag.Regex:
    case ExprKindTag.Template:
      return false;
    case ExprKindTag.New: {
      const made = kind.value;
      const class_ = mentionedId(resolverState(self, fileInSkipTypeAssertions(hir, hir.calls[made].callee)));
      if (class_ !== null) {
        const class2 = canonicalId(class_);
        return class2 === BuiltinId.Proxy || isEvaluator(class2);
      }
      return true;
    }
    default:
      return !foldsToPrimitive(self, operand2);
  }
}

/** Unlike may_read_this(), false for a value whose function is not written in this file. */
export function isFunctionReadingThis(self: Resolver, value: ExprId): boolean {
  const { hir, bound } = self.input;
  let value2: ExprId = fileInSkipTypeAssertions(hir, value);
  const end = MOST_VARIABLES_FOLLOWED + 1;
  for (let i = 0; i < end; i++) {
    const kind = hir.exprs[value2].kind;
    if (kind.kind === ExprKindTag.Fn) {
      const function_ = kind.value;
      return hir.fns[function_].kind !== FnKind.Arrow && readsThis(self, function_);
    }
    if (kind.kind !== ExprKindTag.Ident) return false;
    const binding = bound.binding(value2);
    if (binding.kind !== BindingTag.Symbol) return false;
    const name = binding.value;
    const decls = bound.symbol(name).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (decls.length === 1 && item !== null && item.kind === DeclKind.Fn) {
      const function_ = item.value;
      return readsThis(self, function_);
    }
    const declsItem = decls.length === 1 ? decls[0] : null;
    if (decls.length === 1 && declsItem !== null && declsItem.kind === DeclKind.Var) {
      const pattern = declsItem.value;
      const item = bound.patParent[pattern];
      if (item.kind === PatParentKind.Var && exprIdIsSome(hir.varDecls[item.value].init)) {
        const declaration = item.value;
        value2 = fileInSkipTypeAssertions(hir, hir.varDecls[declaration].init);
      } else {
        return false;
      }
    } else {
      return false;
    }
  }
  return false;
}

function isStoredOverByWhatMayReadThis(self: Resolver, member: ExprId, id: BuiltinId): boolean {
  const { hir, bound } = self.input;
  if (self.input.dialect !== SourceDialect.Program || !keepsWhatIsLaidOverIt(id)) return false;
  const storedTo = self.outermostAssertionOf(member);
  const parentOfExpr = bound.parentOfExpr(storedTo);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const store = parentOfExpr.value;
    // `process += x` stores what the operator makes, which is no function.
    const kind = hir.exprs[store].kind;
    if (kind.kind === ExprKindTag.Assign) {
      const op = kind.op !== 255 ? (kind.op as BinOp) : null;
      const { target, value } = kind;
      if (target === storedTo)
        return (op === null || (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish))) && mayReadThis(self, value);
    }
    return bound.isWriteOnlyAccess(hir, storedTo);
  }
  return bound.isWriteOnlyAccess(hir, storedTo);
}

function laysWhatMayReadThisOverMember(self: Resolver, object: ExprId, name: SemaAtom, descriptor: ExprId): boolean {
  const hir = self.input.hir;
  const holder = valueOf(self, object) ?? heldValueOf(self, object);
  const member = holder !== null ? findNamedMember(self, holder, name) : null;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, descriptor)].kind;
  if (kind.kind !== ExprKindTag.Object) return true;
  const properties = kind.value;
  if (!(self.input.dialect === SourceDialect.Program && member !== null && lookupEntry(canonicalId(member.id)).scope === Scope.Realm))
    return false;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  let found: boolean = false;
  for (let i = from; i < end; i++) {
    const property = propIdFrom(i);
    const property2 = hir.props[property];
    const key = property2.key;
    const holds =
      key.kind === PropKeyKind.Name && key.value === KNOWN_value
        ? mayReadThis(self, property2.value)
        : key.kind === PropKeyKind.Name && key.value === KNOWN_get
          ? mayAnswerWhatReadsThis(self, property2.value)
          : false;
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

function noteNameThatTestsMayLayAbove(self: Resolver, id: BuiltinId, name: SemaAtom): void {
  if (self.input.runsTests && self.input.dialect === SourceDialect.Program && lookupEntry(canonicalId(id)).kind === BuiltinKind.Namespace) {
    self.output.namesAskedForThatAreNotListed.push([id, name]);
  }
}

function listsMember(self: Resolver, object: BuiltinId, name: SemaAtom): boolean {
  const name2 = self.input.names.get(name);
  return name2 !== null && ownMember(holderOf(object), name2) !== null;
}

function noteNamesThatTestsMayLayAbove(self: Resolver, id: BuiltinId, holders: Lasting<ExprId[]>): void {
  for (const holder of holders) {
    const member = findMemberOf(self, holder);
    if (member === null) continue;
    const key = fileInMemberKey(self.input.hir, member);
    let name: SemaAtom;
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const name2 = getValueOfMemberKey(key[1]);
      name = name2;
    } else if (key !== null && key[1].kind === MemberKeyKind.Computed) {
      const key2 = getValueOfMemberKey(key[1]);
      const constantThatKeyIs = findConstantThatKeyIs(self, key2);
      done3: {
        if (constantThatKeyIs.kind === FoldedValueKind.Constant && constantThatKeyIs.value.kind === ConstantKind.String) {
          const constantThatKeyIsName = constantThatKeyIs.value.value;
          if (!listsMember(self, id, constantThatKeyIsName)) {
            name = constantThatKeyIsName;
            break done3;
          }
        }
        {
          if (constantThatKeyIs.kind !== FoldedValueKind.ConstantOutsideDeadZone || constantThatKeyIs.value.kind !== ConstantKind.String)
            continue;
          const constantThatKeyIsName = constantThatKeyIs.value.value;
          if (listsMember(self, id, constantThatKeyIsName)) continue;
          name = constantThatKeyIsName;
        }
      }
    } else {
      continue;
    }
    if (mentionedId(resolverState(self, member)) === null) noteNameThatTestsMayLayAbove(self, id, name);
  }
}

function findWhereVariableHoldsWhatIsStored(self: Resolver, stored: ExprId): Vec<ExprId> {
  const { hir, bound } = self.input;
  const parentOfExpr = bound.parentOfExpr(self.outermostAssertionOf(stored));
  if (parentOfExpr.kind !== ParentKind.Expr) return new Vec<u32>();
  const assignment = parentOfExpr.value;
  const kind = hir.exprs[assignment].kind;
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return new Vec<u32>();
  const { target, value } = kind;
  const binding = bound.binding(target);
  if (binding.kind !== BindingTag.Symbol) return new Vec<u32>();
  const variable = binding.value;
  if (!self.input.runsTests || fileInSkipTypeAssertions(hir, value) !== stored) return new Vec<u32>();
  self.namesByVariable ??= listNamesByVariable(self.input);
  const namesByVariable = self.namesByVariable;
  const names = entriesWithin(namesByVariable.all(), [variable, (variable + 1) >>> 0]);
  const vec = pinned(new Vec<u32>());
  for (const name of names) vec.push(name[1]);
  for (const item of [assignment] as const) vec.push(item);
  return vec.moved();
}

export function findReceiverHandedToOperands(self: Resolver, function_: ExprId, id: BuiltinId): BuiltinId | null {
  const hir = self.input.hir;
  if (self.input.dialect !== SourceDialect.Program) return null;
  const entry = canonicalId(id);
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of OPERANDS_CALLED_WITH_RECEIVER) {
    if (item[0] !== entry) continue;
    const item2 = item[1];
    if (top === null || orderOf(item2, top) >= 0) {
      best = item2;
      top = item2;
    }
  }
  if (best === null) return null;
  const use = classifyUse(self, function_);
  if (use.kind !== MentionUseKind.Called) return null;
  const call = use.value;
  const kind = hir.exprs[call].kind;
  const key = fileInMemberKey(hir, function_);
  if (!(kind.kind === ExprKindTag.Call && key !== null)) return null;
  const operands = kind.value;
  const receiver = key[0];
  const receiver2 = mentionedId(resolverState(self, fileInSkipTypeAssertions(hir, receiver)));
  if (receiver2 === null) return null;
  const isCalled = (index: usize): boolean => {
    const x = index >>> 0;
    return OPERANDS_CALLED_WITH_RECEIVER.some(other => other[0] === entry && other[1] === x);
  };
  const range = hir.calls[operands].args.range();
  const all = hir.ids;
  const [from, to] = range;
  const count = Math.min(to - from, best + 1);
  const mayReadReceiver = anyFrom(0, count, i => {
    const operand = exprIdFrom(all[from + i]);
    return hir.exprs[operand].kind.kind === ExprKindTag.Spread || (isCalled(i) && mayReadThis(self, operand));
  });
  return mayReadReceiver ? receiver2 : null;
}

export function findReceiverHeldAsAnswer(self: Resolver, function_: ExprId, id: BuiltinId): BuiltinId | null {
  const hir = self.input.hir;
  const key = fileInMemberKey(hir, function_);
  if (key === null) return null;
  const receiver = key[0];
  const receiver2 = mentionedId(resolverState(self, fileInSkipTypeAssertions(hir, receiver)));
  if (receiver2 === null) return null;
  if (!ENTRIES_THAT_MAY_ANSWER_RECEIVER.includes(canonicalId(id))) return null;
  const use = classifyUse(self, function_);
  if (use.kind !== MentionUseKind.Called) return null;
  const call = use.value;
  const isHeld = !isAnswerDropped(self, call) || isHandedToCodeLaidAbove(self, call, receiver2);
  return isHeld ? receiver2 : null;
}

function findGlobalReadOff(self: Resolver, this_: ExprId): BuiltinId | null {
  const { hir, bound } = self.input;
  const member = findMemberOf(self, this_);
  if (member === null) return null;
  const key = fileInMemberKey(hir, member);
  if (key === null) return null;
  if (key[1].kind !== MemberKeyKind.Name) return null;
  const name = getValueOfMemberKey(key[1]);
  if (bound.isWriteOnlyAccess(hir, self.outermostAssertionOf(member))) return null;
  const global = findGlobal(self, name);
  return global !== null ? global.id : null;
}

export function findGlobalOutOfSightThrough(self: Resolver, this_: ExprId): BuiltinId | null {
  if (!mayBeGlobalObject(self, this_)) return null;
  if (self.input.hir.exprs[this_].kind.kind === ExprKindTag.Super) return BuiltinId.GlobalThis;
  switch (classifyUse(self, this_).kind) {
    case MentionUseKind.Inspected:
    case MentionUseKind.Called:
      return null;
    case MentionUseKind.Holder:
      return findGlobalReadOff(self, this_);
    case MentionUseKind.ReadByComputedKey:
    case MentionUseKind.Aliased:
    case MentionUseKind.Destructured:
    case MentionUseKind.Exposed:
      return BuiltinId.GlobalThis;
  }
}

export function classifyMentions(self: Resolver): void {
  if (self.mayHoldMadeRequire) {
    const from = self.evaluated[0];
    const end = self.evaluated[1];
    for (let expr = from; expr < end; expr++) classifyMention(self, expr);
    return;
  }
  const end = self.foundOrThis.length;
  for (let index = 0; index < end; index++) {
    const expr = self.foundOrThis.room[index];
    classifyMention(self, expr);
  }
}

function classifyMention(self: Resolver, expr: ExprId): void {
  const exprState = resolverState(self, expr);
  if (exprState.kind === ExprStateKind.Unresolved) {
    const kind = self.input.hir.exprs[expr].kind;
    if (kind.kind === ExprKindTag.This || kind.kind === ExprKindTag.Super) {
      const global = findGlobalOutOfSightThrough(self, expr);
      if (global !== null) {
        mention(self, global);
        resolverExpose(self, global);
      }
      return;
    }
  }
  let state: ExprState;
  if (exprState.kind === ExprStateKind.Unresolved) {
    const made = findMadeRequire(self, expr);
    if (made !== null) state = { kind: ExprStateKind.Held, value: made };
    else return;
  } else {
    state = exprState;
  }
  const exprState2 = state as ExprState;
  if (exprState2.kind === ExprStateKind.DynamicGlobal) {
    const path = exprState2.value;
    mention(self, path.id);
    resolverExpose(self, path.id);
    return;
  }
  const exprState3 = state as ExprState;
  if (exprState3.kind === ExprStateKind.Intrinsic && exprState3.value.kind === IntrinsicKind.LinkedFunction) {
    const function_ = exprState3.value.value;
    self.output.linkedFunctions.push(function_);
    return;
  }
  const id = mentionedId(state);
  if (id === null) return;
  const makesValue = (state as ExprState).kind !== ExprStateKind.Held || fileInMemberKey(self.input.hir, expr) !== null;
  if (makesValue && isCalledWithOtherTexts(self, expr, id)) self.output.calledWithOtherTexts.push(id);
  else if (makesValue && isOnlyCalledWithoutOtherCode(self, expr)) self.output.calledWithoutOtherCode.push(id);
  else if (makesValue) self.output.mentioned.push(id);
  const global = findGlobalHandedOut(self, expr, id);
  if (global !== null) {
    self.output.methodThatHandsOutGlobalObjectMayComeOut = true;
    mention(self, global);
    resolverExpose(self, global);
  }
  if (isModuleCache(id)) noteUseOfModuleCache(self, expr);
  if (isTableOfLoaders(id)) noteUseOfTableOfLoaders(self, expr);
  if (isFunctionThatLoaderCalls(id)) noteUseOfFunctionThatLoaderCalls(self, expr);
  const isHanded = isHandedToCodeLaidAbove(self, expr, id);
  handToCodeLaidAbove(self, id, isHanded);
  const more = isAskedForMemberOfNodeEvents(self, expr, id);
  self.output.inspectsPrototypeChainOfProcess ||= more;
  const receiver = findReceiverHandedToOperands(self, expr, id);
  if (receiver !== null) resolverExpose(self, receiver);
  const receiver2 = findReceiverHeldAsAnswer(self, expr, id);
  if (receiver2 !== null) resolverExpose(self, receiver2);
  if (isStoredOverByWhatMayReadThis(self, expr, id)) {
    const key = fileInMemberKey(self.input.hir, expr);
    let holder: BuiltinId | null;
    if (key !== null) {
      const keyHolder = key[0];
      holder = mentionedId(resolverState(self, fileInSkipTypeAssertions(self.input.hir, keyHolder)));
    } else {
      if (key === null && resolverState(self, expr).kind === ExprStateKind.Builtin) {
        // `escape = reader` lays it on the global object, which may call it as a method. `saved = reader` stores into a variable alone, whatever it held.
        const holder2 = lookupEntry(id).holder;
        holder = holder2 !== null && canonicalId(holder2) === BuiltinId.GlobalThis ? holder2 : null;
      } else {
        holder = null;
      }
    }
    if (holder !== null) resolverExpose(self, holder);
  }
  mentionMembersReadUnderWrittenKeys(self, expr);
  const mentionUse = classifyUse(self, expr);
  const changesMember = isStoredToMember(self, expr) && !hasFlag(canonicalId(id), BUILTIN_FLAGS_IS_GLOBAL_OBJECT);
  if (mentionUse.kind === MentionUseKind.Exposed || resolverIsStoredTo(self, expr) || changesMember) noteEscapedObject(self, id);
  let asWritten: MentionUse;
  switch (mentionUse.kind) {
    case MentionUseKind.Called: {
      const call = mentionUse.value;
      if (isImportSite(self, call)) return;
      const mentionUseCall = mentionUse.value;
      if (asksForSymbolThatHostIgnores(self, mentionUseCall, id)) return;
      const call2 = mentionUse.value;
      self.output.called.push(id);
      if (makesRequire(id) && findMadeRequire(self, call2) === null) {
        self.output.called.push(BuiltinId.ModuleRequire);
        return;
      }
      return;
    }
    case MentionUseKind.Inspected: {
      if (isHandedToHookOfInstanceofAlone(self, expr)) {
        asWritten = mentionUse;
        break;
      }
      self.noteImportedReplacements(expr, id);
      const holders = pinned(findWhereVariableHoldsWhatIsStored(self, expr));
      noteNamesThatTestsMayLayAbove(self, id, holders.all());
      return;
    }
    case MentionUseKind.Exposed:
      if (isHandedToHookOfInstanceofAlone(self, expr)) {
        asWritten = mentionUse;
        break;
      }
      noteHolderOfLoaderFunctionsOutOfSight(self, expr, id);
      exposeToUser(self, expr, id);
      return;
    case MentionUseKind.Holder:
      noteNamesThatTestsMayLayAbove(self, id, [expr]);
      return;
    case MentionUseKind.Aliased:
      self.output.aliasesGlobalObject ||= hasFlag(id, BUILTIN_FLAGS_IS_GLOBAL_OBJECT);
      return;
    case MentionUseKind.ReadByComputedKey:
      noteNamesThatTestsMayLayAbove(self, id, [expr]);
      noteHolderOfLoaderFunctionsOutOfSight(self, expr, id);
      resolverExpose(self, id);
      return;
    case MentionUseKind.Destructured: {
      const pattern = mentionUse.value;
      const value = valueOf(self, expr) ?? heldValueOf(self, expr);
      if (value !== null) {
        destructure(self, value, pattern);
        return;
      }
      noteHolderOfLoaderFunctionsOutOfSight(self, expr, id);
      resolverExpose(self, id);
      return;
    }
  }
  if (asWritten.kind === MentionUseKind.Exposed) noteHolderOfLoaderFunctionsOutOfSight(self, expr, id);
  self.output.handedToHooksOfInstanceof.push(id);
}

function isStoredToMember(self: Resolver, object: ExprId): boolean {
  const object2 = self.outermostAssertionOf(object);
  const parentOfExpr = self.input.bound.parentOfExpr(object2);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const member = parentOfExpr.value;
  const key = fileInMemberKey(self.input.hir, member);
  const holder = key !== null ? key[0] : null;
  return holder === object2 && (resolverIsStoredTo(self, member) || isDeleted(self, member));
}

/**
 * `Reflect.get(Bun, "ModuleGraph")`, `Object.getOwnPropertyDescriptor(Bun, "ModuleGraph")` and `Bun["Module" + "Graph"]` read
 * the member that the key spells, as `Bun.ModuleGraph` does. A test run asks what its files mention to tell whether it stays
 * in its compiled files, and what only goes out of sight there opens nothing.
 */
function mentionMembersReadUnderWrittenKeys(self: Resolver, holder: ExprId): void {
  const hir = self.input.hir;
  const written = self.outermostAssertionOf(holder);
  const parentOfExpr = self.input.bound.parentOfExpr(written);
  if (parentOfExpr.kind !== ParentKind.Expr) return;
  const user = parentOfExpr.value;
  const exprId = fileInMemberKey(hir, user);
  const callTakingFirst = findCallTakingFirst(self, written);
  let key: ExprId | null;
  done: {
    if (exprId !== null && exprId[1].kind === MemberKeyKind.Computed) {
      const object = exprId[0];
      const key2 = getValueOfMemberKey(exprId[1]);
      if (object === written) {
        key = key2;
        break done;
      }
    }
    if (callTakingFirst !== null) {
      const [, call, function_] = callTakingFirst;
      const readsMember: boolean = [
        canonicalId(BuiltinId.ReflectGet),
        canonicalId(BuiltinId.ReflectGetOwnPropertyDescriptor),
        canonicalId(BuiltinId.ObjectGetOwnPropertyDescriptor),
      ].includes(function_);
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      const from2 = rangeFrom + 1;
      key = from2 < to && readsMember ? exprIdFrom(ids[from2]) : null;
    } else {
      key = null;
    }
  }
  const object = valueOf(self, holder) ?? heldValueOf(self, holder);
  if (key !== null && object !== null) mentionMembersUnderWrittenKey(self, object, key);
}

function mentionMembersUnderWrittenKey(self: Resolver, object: ResolvedValue, key: ExprId): void {
  for (const name of self.findNamesWrittenAsKey(key).all()) {
    const member = findMember(self, object, name);
    if (member !== null) mention(self, member.id);
  }
}

function findCallTakingFirst(self: Resolver, operand: ExprId): [ExprId, CallId, BuiltinId] | null {
  const hir = self.input.hir;
  const parentOfExpr = self.input.bound.parentOfExpr(operand);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const user = parentOfExpr.value;
  const kind = hir.exprs[user].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const call = kind.value;
  const range = hir.calls[call].args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (!(rangeFrom < to && exprIdFrom(ids[rangeFrom]) === operand)) return null;
  const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
  const function_ = mentionedId(resolverState(self, callee));
  if (function_ === null) return null;
  return [user, call, canonicalId(function_)];
}

function isAnswerDropped(self: Resolver, call: ExprId): boolean {
  "use inline";
  if (classifyUse(self, call).kind === MentionUseKind.Inspected) return true;
  return false;
}

function countStepsUpWhereOnlyLookedAt(self: Resolver, value: ExprId): u32 | null {
  const { hir, bound } = self.input;
  const isOfBun = self.input.dialect === SourceDialect.Runtime;
  let most: u32 = 0;
  const pending = pinned(new Vec<[u32, u32]>(64));
  pending.push([value, 0]);
  while (pending.length > 0) {
    const [value, steps] = pending.pop();
    switch (classifyUse(self, value).kind) {
      case MentionUseKind.Inspected:
        most = Math.max(most, steps);
        break;
      case MentionUseKind.Aliased: {
        const parentOfExpr = bound.parentOfExpr(self.outermostAssertionOf(value));
        if (parentOfExpr.kind !== ParentKind.VarInit) return null;
        const declaration = parentOfExpr.value;
        const initializedBinding = bound.initializedBinding(hir.varDecls[declaration].pat);
        if (initializedBinding.kind !== BindingTag.Symbol) return null;
        const holder = initializedBinding.value;
        most = Math.max(most, steps);
        self.namesByVariable ??= listNamesByVariable(self.input);
        const namesByVariable = self.namesByVariable;
        const names = entriesWithin(namesByVariable.all(), [holder, (holder + 1) >>> 0]);
        for (const name of names) pending.push([name[1], steps]);
        break;
      }
      case MentionUseKind.Exposed: {
        const operand = self.outermostAssertionOf(value);
        const callTakingFirst = findCallTakingFirst(self, operand);
        if (callTakingFirst === null) return null;
        if (callTakingFirst[2] === BuiltinId.ObjectGetPrototypeOf || callTakingFirst[2] === BuiltinId.ReflectGetPrototypeOf) {
          const answer = callTakingFirst[0];
          pending.push([answer, (steps + 1) >>> 0]);
        } else if (callTakingFirst[2] === BuiltinId.ReflectSetPrototypeOf && isOfBun) {
          most = Math.max(most, steps);
        } else {
          done3: {
            if (callTakingFirst[2] === BuiltinId.ObjectSetPrototypeOf) {
              const answer = callTakingFirst[0];
              if (isOfBun && isAnswerDropped(self, answer)) {
                most = Math.max(most, steps);
                break done3;
              }
            }
            return null;
          }
        }
        break;
      }
      case MentionUseKind.Holder:
      case MentionUseKind.ReadByComputedKey:
      case MentionUseKind.Called:
      case MentionUseKind.Destructured:
        return null;
    }
  }
  return most;
}

function handsHolderToNobody(self: Resolver, descriptor: ExprId): boolean {
  const hir = self.input.hir;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, descriptor)].kind;
  if (kind.kind !== ExprKindTag.Object) return false;
  const properties = kind.value;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  return allFrom(from, end, i => {
    const f = (property: PropId): boolean => {
      const property2 = hir.props[property];
      const key = property2.key;
      if (key.kind !== PropKeyKind.Name) return false;
      const name = key.value;
      const isAccessor = name === KNOWN_get || name === KNOWN_set;
      switch (property2.kind) {
        case PropKind.Init:
          if (isAccessor) {
            const function_ = fileInSkipTypeAssertions(hir, property2.value);
            const kind = hir.exprs[function_].kind;
            if (kind.kind === ExprKindTag.Fn) {
              const function2 = kind.value;
              if (hir.fns[function2].kind === FnKind.Arrow) return true;
            }
            return false;
          }
          return !isAccessor;
        case PropKind.Shorthand:
        case PropKind.Method:
          return !isAccessor;
        default:
          return false;
      }
    };
    return f(propIdFrom(i));
  });
}

function exposeToUser(self: Resolver, object: ExprId, id: BuiltinId): void {
  const { hir, bound } = self.input;
  const operand = self.outermostAssertionOf(object);
  const parentOfExpr = bound.parentOfExpr(operand);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const user = parentOfExpr.value;
    const kind = hir.exprs[user].kind;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.In) {
      const left = kind.left;
      if (kind.right === operand) {
        searchFor(self, object, id, left);
        return;
      }
    }
  }
  const callTakingFirst = findCallTakingFirst(self, operand);
  if (callTakingFirst === null) {
    resolverExpose(self, id);
    return;
  }
  const [answer, call, function_] = callTakingFirst;
  const climbs = function_ === BuiltinId.ObjectGetPrototypeOf || function_ === BuiltinId.ReflectGetPrototypeOf;
  if (climbs) {
    const further = countStepsUpWhereOnlyLookedAt(self, answer);
    if (further !== null) {
      const more = further > 0 && standsBelowPrototypeLinkedAnew(self, id);
      self.output.inspectsPrototypeChainOfProcess ||= more;
      return;
    }
  }
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  const from2 = from + 1;
  let further = subarray(all, from2, to);
  const left = further;
  if (left.length > 0) further = subarray(left, 1);
  const second = left.length > 0 ? left[0] : null;
  const left2 = further;
  if (left2.length > 0) further = subarray(left2, 1);
  const third = left2.length > 0 ? left2[0] : null;
  if (
    function_ === BuiltinId.ReflectDefineProperty &&
    second !== null &&
    third !== null &&
    handsHolderToNobody(self, third) &&
    !definesWhatMayReadThisOverMember(self, object, second, third)
  ) {
    searchFor(self, object, id, second);
    return;
  }
  if (
    function_ === BuiltinId.ObjectDefineProperty &&
    second !== null &&
    third !== null &&
    isAnswerDropped(self, answer) &&
    handsHolderToNobody(self, third) &&
    !definesWhatMayReadThisOverMember(self, object, second, third)
  ) {
    self.output.globalObjectMayBeLookedThrough ||= hasFlag(id, BUILTIN_FLAGS_IS_GLOBAL_OBJECT);
    searchFor(self, object, id, second);
    return;
  }
  if (function_ === BuiltinId.ObjectDefineProperties && second !== null && isAnswerDropped(self, answer)) {
    self.output.globalObjectMayBeLookedThrough ||= hasFlag(id, BUILTIN_FLAGS_IS_GLOBAL_OBJECT);
    searchForKeysOf(self, object, id, second);
    return;
  }
  resolverExpose(self, id);
}

function definesWhatMayReadThisOverMember(self: Resolver, object: ExprId, key: ExprId, descriptor: ExprId): boolean {
  const hir = self.input.hir;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, key)].kind;
  if (kind.kind === ExprKindTag.String) {
    const name = kind.value;
    return laysWhatMayReadThisOverMember(self, object, name, descriptor);
  }
  return false;
}

function searchFor(self: Resolver, object: ExprId, id: BuiltinId, key: ExprId): void {
  const hir = self.input.hir;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, key)].kind;
  if (kind.kind === ExprKindTag.String) {
    const name = kind.value;
    if (!isInheritedObjectPrototypeMember(self, id, name)) {
      const more = isInheritedFromNodeEvents(self, id, name);
      self.output.inspectsPrototypeChainOfProcess ||= more;
      mentionMember(self, object, name);
      return;
    }
  }
  resolverExpose(self, id);
}

function searchForKeysOf(self: Resolver, object: ExprId, id: BuiltinId, descriptors: ExprId): void {
  const hir = self.input.hir;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, descriptors)].kind;
  if (kind.kind !== ExprKindTag.Object) {
    resolverExpose(self, id);
    return;
  }
  const properties = kind.value;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  let found: boolean = true;
  for (let i = from; i < end; i++) {
    const property = propIdFrom(i);
    const property2 = hir.props[property];
    const key = property2.key;
    const x =
      key.kind === PropKeyKind.Name &&
      !isInheritedObjectPrototypeMember(self, id, key.value) &&
      !laysWhatMayReadThisOverMember(self, object, key.value, property2.value);
    if (!(x && property2.kind === PropKind.Init && handsHolderToNobody(self, property2.value))) {
      found = false;
      break;
    }
  }
  if (!found) {
    resolverExpose(self, id);
    return;
  }
  const fromStart = properties.start;
  const end2 = (properties.start + properties.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const property = propIdFrom(i);
    const key = hir.props[property].key;
    if (key.kind === PropKeyKind.Name) {
      const name = key.value;
      mentionMember(self, object, name);
    }
  }
}

function mentionMember(self: Resolver, object: ExprId, name: SemaAtom): void {
  const holder = valueOf(self, object) ?? heldValueOf(self, object);
  const member = holder !== null ? findNamedMember(self, holder, name) : null;
  if (member !== null) mention(self, member.id);
}

function walksListsAsTheLanguageSays(self: Resolver): boolean {
  const input = self.input;
  const stays = (id: BuiltinId): boolean => isLocked(id) && searchBy(input.replaced, x => orderOf(x, id)) instanceof ThrownUsize;
  return !input.runsTests && stays(BuiltinId.ArrayPrototypeSymbolIterator) && stays(BuiltinId.ArrayIteratorPrototypeNext);
}

function writesOtherText(self: Resolver, call: CallId, listed: CallsForTexts): boolean {
  const input = self.input;
  const hir = input.hir;
  const position = listed.argument;
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  const count = Math.min(to - from, position + 1);
  if (
    anyFrom(0, count, i => {
      const operand = exprIdFrom(all[from + i]);
      return hir.exprs[operand].kind.kind === ExprKindTag.Spread;
    })
  ) {
    return false;
  }
  const range2 = hir.calls[call].args.range();
  const ids = hir.ids;
  const [from2, to2] = range2;
  const from3 = from2 + position;
  if (from3 >= to2) return false;
  const operand = exprIdFrom(ids[from3]);
  const operand2 = fileInSkipTypeAssertions(hir, operand);
  const folded = input.decisions.constant(hir, operand2);
  let known: Pinned<Vec<Constant>>;
  let values: Lasting<Constant[]>;
  switch (folded.kind) {
    case FoldedValueKind.Constant:
      values = [folded.value];
      break;
    case FoldedValueKind.ConstantOutsideDeadZone:
      values = [folded.value];
      break;
    case FoldedValueKind.Unknown:
      if (walksListsAsTheLanguageSays(self)) {
        known = knownSet(self, operand2);
        values = known.all();
        break;
      }
      values = [];
      break;
  }
  const isOtherText = (value: Constant): boolean => {
    switch (value.kind) {
      case ConstantKind.String: {
        const text = value.value;
        const name = input.names.get(text);
        return name === null || !listed.texts.includes(name);
      }
      case ConstantKind.Undefined:
      case ConstantKind.Null:
      case ConstantKind.Boolean:
      case ConstantKind.Number:
      case ConstantKind.BigInt:
        return false;
    }
    unreachable();
  };
  return values.length !== 0 && values.every(x => isOtherText(x));
}

export function foldsToPrimitive(self: Resolver, expr: ExprId): boolean {
  "use inline";
  const constant = self.input.decisions.constant(self.input.hir, expr);
  if (constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone) return true;
  return false;
}

function writesOperand(self: Resolver, operand: ExprId | null, expected: WrittenOperand): boolean {
  const hir = self.input.hir;
  const operand2 = operand !== null ? fileInSkipTypeAssertions(hir, operand) : null;
  const kind = operand2 !== null ? hir.exprs[operand2].kind : null;
  if (kind !== null && kind.kind === ExprKindTag.Spread) return false;
  const folded = operand2 !== null ? self.input.decisions.constant(hir, operand2) : null;
  const written =
    folded !== null && (folded.kind === FoldedValueKind.Constant || folded.kind === FoldedValueKind.ConstantOutsideDeadZone)
      ? folded.value
      : null;
  switch (expected.kind) {
    case WrittenOperandKind.Any:
    case WrittenOperandKind.AnyFurther:
      return true;
    case WrittenOperandKind.Function:
      if (kind !== null && kind.kind === ExprKindTag.Fn) {
        const function_ = kind.value;
        if (hir.fns[function_].kind === FnKind.Arrow) return true;
      }
      return false;
    case WrittenOperandKind.Integer: {
      const { least, most, mayBeLeftOut } = expected;
      if (operand2 === null) return mayBeLeftOut;
      if (written !== null && written.kind === ConstantKind.Number) {
        const number = written.value;
        return (
          numberFract(+number) === 0 &&
          !(number === 0 && numberIsSignNegative(+number)) &&
          number >= Number(least) &&
          number <= Number(most)
        );
      }
      return false;
    }
    case WrittenOperandKind.PrimitivesFurther: {
      const { null_, boolean_, number, string_ } = expected;
      if (written !== null && written.kind === ConstantKind.Null) return null_;
      if (written !== null && written.kind === ConstantKind.Boolean) return boolean_;
      if (written !== null && written.kind === ConstantKind.Number) return number;
      if (written !== null && written.kind === ConstantKind.String) return string_;
      return false;
    }
  }
}

function writesOperands(self: Resolver, call: CallId, expected: Lasting<WrittenOperand[]>): boolean {
  const hir = self.input.hir;
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  let operands = subarray(all, from, to);
  for (const expected2 of expected) {
    if (expected2.kind === WrittenOperandKind.AnyFurther || expected2.kind === WrittenOperandKind.PrimitivesFurther) {
      let found: boolean = true;
      for (;;) {
        const left = operands;
        if (left.length === 0) break;
        operands = subarray(left, 1);
        if (!writesOperand(self, left[0], expected2)) {
          found = false;
          break;
        }
      }
      return found;
    }
    const left = operands;
    if (left.length > 0) operands = subarray(left, 1);
    if (!writesOperand(self, left.length > 0 ? left[0] : null, expected2)) return false;
  }
  const left = operands;
  if (left.length > 0) operands = subarray(left, 1);
  return left.length === 0;
}

export function findQuietCall(self: Resolver, call: ExprId): QuietCall | null {
  const kind = self.input.hir.exprs[call].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const operands = kind.value;
  const id = mentionedId(resolverState(self, self.input.hir.calls[operands].callee));
  if (id === null) return null;
  const entry = lookupEntry(canonicalId(id));
  if (self.input.dialect !== SourceDialect.Program || entry.callsForTexts().length !== 0) return null;
  return entry.callsThatRunNoOtherCode().find(item => writesOperands(self, operands, item.operands)) ?? null;
}

export function isFunctionThatQuietCallWants(self: Resolver, function_: ExprId): boolean {
  const hir = self.input.hir;
  const parentOfExpr = self.input.bound.parentOfExpr(function_);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const call = parentOfExpr.value;
  const quiet = findQuietCall(self, call);
  const kind = hir.exprs[call].kind;
  if (!(quiet !== null && kind.kind === ExprKindTag.Call)) return false;
  const operands = kind.value;
  const range = hir.calls[operands].args.range();
  const all = hir.ids;
  const [from, to] = range;
  const position = positionFrom(from, to, i => exprIdFrom(all[i]) === function_);
  return (
    handsOnNoObject(self, call, quiet) &&
    position !== null &&
    position < quiet.operands.length &&
    quiet.operands[position].kind === WrittenOperandKind.Function
  );
}

export function handsOnNoObject(self: Resolver, call: ExprId, quiet: QuietCall): boolean {
  if (quiet.answersPrimitive) return true;
  const parentOfExpr = self.input.bound.parentOfExpr(call);
  if (parentOfExpr.kind === ParentKind.Stmt) {
    if (classifyUse(self, call).kind === MentionUseKind.Inspected) return true;
    return false;
  }
  if (parentOfExpr.kind === ParentKind.FnBody) {
    const function_ = parentOfExpr.value;
    const owner = self.input.bound.fns[function_].owner;
    if (owner.kind === FnOwnerKind.Expr) {
      const written = owner.value;
      return isFunctionThatQuietCallWants(self, written);
    }
    return false;
  }
  return false;
}

function isOnlyCalledWithoutOtherCode(self: Resolver, function_: ExprId): boolean {
  const use = classifyUse(self, function_);
  if (use.kind !== MentionUseKind.Called) return false;
  const call = use.value;
  const quiet = findQuietCall(self, call);
  return quiet !== null && handsOnNoObject(self, call, quiet);
}

function isCalledWithOtherTexts(self: Resolver, function_: ExprId, id: BuiltinId): boolean {
  const lists = lookupEntry(canonicalId(id)).callsForTexts();
  if (lists.length === 0) return false;
  const use = classifyUse(self, function_);
  if (use.kind !== MentionUseKind.Called) return false;
  const call = use.value;
  const kind = self.input.hir.exprs[call].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const operands = kind.value;
  const isAnswerDropped = classifyUse(self, call).kind === MentionUseKind.Inspected;
  return isAnswerDropped && lists.every(x => writesOtherText(self, operands, x));
}

export function isTakenAsValue(self: Resolver, read: ExprId): boolean {
  const hir = self.input.hir;
  const key = fileInMemberKey(hir, read);
  const object = key !== null ? hir.exprs[key[0]].kind : null;
  const use = classifyUse(self, read);
  switch (use.kind) {
    case MentionUseKind.Called: {
      if (object !== null && object.kind === ExprKindTag.Super) return true;
      const user = use.value;
      const kind = hir.exprs[user].kind;
      if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.TaggedTemplate) {
        const call = kind.value;
        return fileInSkipTypeAssertions(hir, hir.calls[call].callee) !== read;
      }
      return true;
    }
    case MentionUseKind.Inspected:
      return false;
    default:
      return true;
  }
}

function isHandedToWhatHandsOutWhatLiesUnderKeys(self: Resolver, holder: ExprId): boolean {
  const hir = self.input.hir;
  const parentOfExpr = self.input.bound.parentOfExpr(self.outermostAssertionOf(holder));
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const user = parentOfExpr.value;
  const kind = hir.exprs[user].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
  const id = mentionedId(resolverState(self, callee));
  return id !== null && ENTRIES_HANDING_OUT_WHAT_LIES_UNDER_KEYS.includes(canonicalId(id));
}

function isHandedToNobody(self: Resolver, prototype: ExprId): boolean {
  const hir = self.input.hir;
  const parentOfExpr = self.input.bound.parentOfExpr(self.outermostAssertionOf(prototype));
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const user = parentOfExpr.value;
  const kind = hir.exprs[user].kind;
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.In) return fileInSkipTypeAssertions(hir, kind.right) === prototype;
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    const range = hir.calls[call].args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    const first = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
    return first !== null && fileInSkipTypeAssertions(hir, first) === prototype && self.isRunByPlainCall(user, BuiltinId.ObjectCreate);
  }
  return false;
}

function isPrototypeThatIsHandedOn(self: Resolver, holder: ExprId, id: BuiltinId): boolean {
  "use inline";
  return lookupEntry(canonicalId(id)).kind === BuiltinKind.Prototype && !isHandedToNobody(self, holder);
}

function takesMethodThatHandsOutGlobalObjectOff(self: Resolver, holder: ExprId, id: BuiltinId): boolean {
  switch (classifyUse(self, holder).kind) {
    case MentionUseKind.Inspected:
    case MentionUseKind.Called:
    case MentionUseKind.Aliased:
      return false;
    case MentionUseKind.Exposed:
      if (!isPrototypeThatIsHandedOn(self, holder, id) && !isHandedToWhatHandsOutWhatLiesUnderKeys(self, holder)) return false;
      return findsMethodThatHandsOutGlobalObject(id, null);
    case MentionUseKind.Holder: {
      const parentOfExpr = self.input.bound.parentOfExpr(holder);
      if (parentOfExpr.kind !== ParentKind.Expr) return false;
      const read = parentOfExpr.value;
      const key = fileInMemberKey(self.input.hir, read);
      if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return false;
      const name = getValueOfMemberKey(key[1]);
      const name2 = self.input.names.get(name);
      return name2 !== null && findsMethodThatHandsOutGlobalObject(id, name2) && isTakenAsValue(self, read);
    }
    case MentionUseKind.ReadByComputedKey:
    case MentionUseKind.Destructured:
      return findsMethodThatHandsOutGlobalObject(id, null);
  }
}

export function findGlobalHandedOut(self: Resolver, expr: ExprId, id: BuiltinId): BuiltinId | null {
  const handsItOut =
    self.input.dialect === SourceDialect.Program &&
    (takesMethodThatHandsOutGlobalObjectOff(self, expr, id) ||
      (handsOutGlobalObject(id) && !listensForEventThatProgramAloneDispatches(self, expr, id)));
  return handsItOut ? BuiltinId.GlobalThis : null;
}

function listensForEventThatProgramAloneDispatches(self: Resolver, function_: ExprId, id: BuiltinId): boolean {
  const use = classifyUse(self, function_);
  if (use.kind !== MentionUseKind.Called) return false;
  const call = use.value;
  const kind = self.input.hir.exprs[call].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const operands = kind.value;
  const hir = self.input.hir;
  const range = hir.calls[operands].args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  const kindOfEvent = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
  const text = kindOfEvent !== null ? constantText(self, kindOfEvent) : null;
  let listener = addsListener(id);
  if (listener) {
    if (text !== null) {
      const text2 = self.input.atoms.bytes(text);
      listener = !(
        isSame(text2, EVENTS_THAT_NATIVE_CODE_DISPATCHES_ON_GLOBAL_OBJECT[0]) ||
        isSame(text2, EVENTS_THAT_NATIVE_CODE_DISPATCHES_ON_GLOBAL_OBJECT[1]) ||
        isSame(text2, EVENTS_THAT_NATIVE_CODE_DISPATCHES_ON_GLOBAL_OBJECT[2])
      );
    } else {
      listener = false;
    }
  }
  return listener;
}

function isImportSite(self: Resolver, call: ExprId): boolean {
  const sites: ImportSiteKind = { kind: ImportSiteKindTag.Require, value: call };
  const sites2: ImportSiteKind = { kind: ImportSiteKindTag.ImportMetaRequire, value: call };
  const sites3: ImportSiteKind = { kind: ImportSiteKindTag.GetBuiltinModule, value: call };
  const all: Lasting<ImportSiteKind[]> = [sites, sites2, sites3];
  return all.some(x => self.input.targets.hasSite(x));
}

function destructure(self: Resolver, holder: ResolvedValue, pattern: PatId): void {
  const input = self.input;
  const workStack = pinned(new Vec<[ResolvedValue, u32]>(64));
  workStack.push([holder, pattern]);
  while (workStack.length > 0) {
    const [holder, pattern] = workStack.pop();
    const kind = input.hir.pats[pattern].kind;
    if (kind.kind !== PatKindTag.Object) continue;
    const props = kind.value;
    const from = props.start;
    const end = (props.start + props.len) >>> 0;
    for (let i = from; i < end; i++) {
      const prop = patPropIdFrom(i);
      const inputProp = input.hir.patProps[prop];
      const key = inputProp.key;
      if (key.kind !== PropKeyKind.Name) {
        const inputPropKey = inputProp.key;
        if (inputPropKey.kind === PropKeyKind.Computed) {
          const key = inputPropKey.value;
          mentionMembersUnderWrittenKey(self, holder, key);
        }
        resolverExpose(self, holder.path.id);
        continue;
      }
      const name = key.value;
      if (inputProp.isRest) {
        resolverExpose(self, holder.path.id);
        continue;
      }
      const isHanded = mayBeAnsweredByAccessorAbove(self, holder.path.id, name);
      handToCodeLaidAbove(self, holder.path.id, isHanded);
      const more = isInheritedFromNodeEvents(self, holder.path.id, name);
      self.output.inspectsPrototypeChainOfProcess ||= more;
      if (isInheritedObjectPrototypeMember(self, holder.path.id, name)) resolverExpose(self, holder.path.id);
      const member = findNamedMember(self, holder, name);
      if (member === null) {
        noteNameThatTestsMayLayAbove(self, holder.path.id, name);
        continue;
      }
      mention(self, member.id);
      switch (input.hir.pats[inputProp.value].kind.kind) {
        case PatKindTag.Ident:
          if (isLocalAlias(self, inputProp.value)) break;
          resolverExpose(self, member.id);
          break;
        case PatKindTag.Array:
          resolverExpose(self, member.id);
          break;
        case PatKindTag.Object:
          workStack.push([ResolvedValue.object(member), inputProp.value]);
          break;
        case PatKindTag.Missing:
          break;
      }
    }
  }
}
