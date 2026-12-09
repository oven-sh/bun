"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { bytesOf } from "../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { parseUsize } from "../../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, filled, isSameList, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { int, latin1, subarray } from "dough";
import type { ResolvedBuiltins } from "../builtins/resolve.ts";
import { parsedSource } from "../load/sources.ts";
import type { FileOfRun } from "./index.ts";
import { findOutermostAssertion } from "./out-of-sight.ts";
import { split } from "../../bun-core/string/immutable.ts";
import { BuiltinId } from "../../codegen/aot-builtin-ids.ts";
import { MemberLookupKind, canonicalId, findName, member as aotBuiltinTableMember } from "../../codegen/aot-builtin-table.ts";
import { u32Cmp } from "../../common/answers.ts";
import { OfU32AndAtomAtom } from "../../common/manuals.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { type Interner, type SemaAtom, __proto__, atomIsNone } from "../../sema/atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  FnOwnerKind,
  ParentKind,
  type PatParent,
  PatParentKind,
  type SymbolId,
  getValueOfDecl,
  symbolIdCmp,
  symbolIdIsSome,
} from "../../sema/bind/index.ts";
import { BindingInitializerKind, BindingTag, equalsBinding } from "../../sema/bind/runtime.ts";
import { ConstantKind, FoldedValueKind, getValueOfConstant, getValueOfFoldedValue } from "../../sema/fold.ts";
import { KnownSets } from "../../sema/fold/known-sets.ts";
import {
  BinOp,
  type CallId,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_REST,
  FnKind,
  type IdList,
  type ImportId,
  NameKind,
  type ParamId,
  type PatId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  StmtKindTag,
  ThrownExprId,
  type TypeNodeId,
  TypeNodeKindTag,
  UnOp,
  atomFrom,
  equalsPropKey,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInTemplateTexts,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  typeNodeIdFrom,
  typeNodeIdSome,
} from "../../sema/hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../sema/hir/expr-flags.ts";
import { fileInRuntimeBindingKey } from "../../sema/hir/runtime-syntax.ts";
import { ImportSiteKindTag } from "../../sema/import-sites.ts";
import { findValuesOfParameter } from "../../sema/import-sites/parameters.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import { type FileId, type Files, OfFileId, fileIdCmp } from "../../sema/program.ts";
import { type CodeAnswer, CodeAnswerKind, filesCompiled } from "../../sema/program/code-graph.ts";
import { CodeResolutionKind, SiteResolutionKind } from "../../sema/resolve/code.ts";
import type { FinishedFile } from "../../sema/resolve/code-host.ts";
import { sharedSortByKey, sharedSortUnstableByKey } from "../../sema/util.ts";

function equalsStep(step: Step, step2: Step): boolean {
  switch (step.kind) {
    case StepKind.Member:
      return step2.kind === StepKind.Member && step.value === step2.value;
    case StepKind.AnyElement:
      return step2.kind === StepKind.AnyElement;
    case StepKind.Row:
      return step2.kind === StepKind.Row && step.value === step2.value;
  }
}

function findMemberOf(holder: BuiltinId, atoms: Pinned<Interner>, name: SemaAtom): BuiltinId | null {
  const builtinName = findName(atoms.bytes(name));
  if (builtinName === null) return null;
  const memberLookup = aotBuiltinTableMember(holder, builtinName);
  if (memberLookup.kind === MemberLookupKind.Found) {
    const member = memberLookup.value;
    return canonicalId(member);
  }
  return null;
}

function handsEachItemToCallback(method: BuiltinId): boolean {
  "use inline";
  switch (method) {
    case BuiltinId.ArrayPrototypeForEach:
    case BuiltinId.ArrayPrototypeMap:
    case BuiltinId.ArrayPrototypeFlatMap:
    case BuiltinId.ArrayPrototypeFilter:
    case BuiltinId.ArrayPrototypeSome:
    case BuiltinId.ArrayPrototypeEvery:
    case BuiltinId.ArrayPrototypeFind:
      return true;
    default:
      return false;
  }
}

function leavesItsListAsItIs(method: BuiltinId): boolean {
  let handsEachItem = handsEachItemToCallback(method);
  if (!handsEachItem) {
    switch (method) {
      case BuiltinId.ArrayPrototypeAt:
      case BuiltinId.ArrayPrototypeConcat:
      case BuiltinId.ArrayPrototypeEntries:
      case BuiltinId.ArrayPrototypeFindIndex:
      case BuiltinId.ArrayPrototypeFindLast:
      case BuiltinId.ArrayPrototypeIncludes:
      case BuiltinId.ArrayPrototypeIndexOf:
      case BuiltinId.ArrayPrototypeJoin:
      case BuiltinId.ArrayPrototypeKeys:
      case BuiltinId.ArrayPrototypeLastIndexOf:
      case BuiltinId.ArrayPrototypeReduce:
      case BuiltinId.ArrayPrototypeSlice:
      case BuiltinId.ArrayPrototypeValues:
        handsEachItem = true;
        break;
      default:
        handsEachItem = false;
    }
  }
  return handsEachItem;
}

function findCallThatTakesCallback(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, parameter: ParamId): [CallId, ExprId] | null {
  const owner = bound.fns[bound.paramFn[parameter]].owner;
  if (owner.kind !== FnOwnerKind.Expr) return null;
  let callback: ExprId = owner.value;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(callback);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) !== callback) break;
    callback = parent;
  }
  const parentOfExpr = bound.parentOfExpr(callback);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const user = parentOfExpr.value;
  const kind = hir.exprs[user].kind;
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    if (anyFrom(from, to, i => exprIdFrom(all[i]) === callback)) return [call, callback];
  }
  return null;
}

export function findItemsHandedToCallback(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  atoms: Pinned<Interner>,
  mention: ExprId,
): IdList<ExprId> | null {
  const binding = bound.binding(mention);
  if (binding.kind !== BindingTag.Symbol) return null;
  const name = binding.value;
  const decls = bound.symbol(name).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return null;
  const pattern = item.value;
  const boundItem = bound.patParent[pattern];
  if (boundItem.kind !== PatParentKind.Param) return null;
  const parameter = boundItem.value;
  const function_ = bound.paramFn[parameter];
  const self2 = hir.fns[function_].params;
  const fromStart = self2.start;
  const end = (self2.start + self2.len) >>> 0;
  const isFirstAsHanded =
    fromStart < end &&
    paramIdFrom(fromStart) === parameter &&
    hir.fns[function_].kind === FnKind.Arrow &&
    exprIdIsNone(hir.params[parameter].default_) &&
    (hir.params[parameter].flags & FLAGS_REST) === 0 &&
    bound.storesTo(name).length === 0 &&
    !bound.isVisibleToEval(name) &&
    bound.isEvaluatedIdent(mention) &&
    bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: mention }) === null;
  const callThatTakesCallback = findCallThatTakesCallback(hir, bound, parameter);
  if (callThatTakesCallback === null) return null;
  const [call, callback] = callThatTakesCallback;
  if (!isFirstAsHanded) return null;
  const list = hir.calls[call].args;
  const range = hir.calls[call].args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (!(rangeFrom < to && exprIdFrom(ids[rangeFrom]) === callback)) return null;
  const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, hir.calls[call].callee));
  if (key === null) return null;
  if (key[1].kind !== MemberKeyKind.Name) return null;
  const list2 = key[0];
  const method = getValueOfMemberKey(key[1]);
  const method2 = findMemberOf(BuiltinId.ArrayPrototype, atoms, method);
  if (method2 === null) return null;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, list2)].kind;
  if (kind.kind === ExprKindTag.Array) {
    const items = kind.value;
    if (handsEachItemToCallback(method2)) return items;
  }
  return null;
}

const enum StepKind {
  Member,
  AnyElement,
  Row,
}
type Step =
  | { readonly kind: StepKind.Member; readonly value: SemaAtom }
  | { readonly kind: StepKind.AnyElement }
  | { readonly kind: StepKind.Row; readonly value: u32 };

function readCmp(self: Read, other: Read): int {
  return orderOf(self, other);
}

const enum Read {
  Whole,
  FromOutside,
  NotRead,
}

class Following implements Value {
  constructor(
    readonly known: Pinned<KnownSets>,
    readonly path: Inline<Pinned<Vec<Step>>>,
    readonly onTheWay: Inline<Pinned<Vec<[ExprId, Pinned<Vec<Step>>]>>>,
    public sumsBeingFilled: usize,
    readonly texts: Inline<Pinned<Vec<SemaAtom>>>,
  ) {}
}

export class NamesFromOutside implements Value {
  constructor(
    readonly request: Pinned<FinishedFile>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly isInPackage: boolean,
    readonly calls: Inline<Pinned<Vec<[ExprId, CallId]>>>,
    readonly namesStored: Inline<Pinned<Vec<SemaAtom>>>,
    readonly namesStoredAboveLiterals: Inline<Pinned<Vec<[BuiltinId, SemaAtom]>>>,
  ) {}

  static new(request: Pinned<FinishedFile>, builtins: Pinned<ResolvedBuiltins>, isInPackage: boolean): Pinned<NamesFromOutside> {
    "use inline";
    return new NamesFromOutside(
      request,
      builtins,
      isInPackage,
      /* calls */ new Vec<[u32, u32]>(),
      /* namesStored */ new Vec<u32>(),
      /* namesStoredAboveLiterals */ new Vec<[BuiltinId, u32]>(),
    );
  }

  findConstantText(this: Pinned<NamesFromOutside>, value: ExprId): SemaAtom | null {
    const hir = this.request.hir;
    const constant = this.request.analysis.decisions.constant(hir, fileInSkipTypeAssertions(hir, value));
    if (
      (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
      (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
    ) {
      const text = getValueOfConstant(getValueOfFoldedValue(constant));
      return text;
    }
    return null;
  }

  collectTextsOfWrittenType(this: Pinned<NamesFromOutside>, written: TypeNodeId, texts: Pinned<Vec<SemaAtom>>): boolean {
    const hir = this.request.hir;
    const typeNodeId = typeNodeIdSome(written);
    const typeNodeKind = typeNodeId !== null ? hir.types[typeNodeId].kind : null;
    if (typeNodeKind !== null && typeNodeKind.kind === TypeNodeKindTag.StringLit) {
      const text = typeNodeKind.value;
      texts.push(text);
      return true;
    }
    if (typeNodeKind !== null && typeNodeKind.kind === TypeNodeKindTag.Union) {
      const parts = typeNodeKind.value;
      const range = parts.range();
      const all = hir.ids;
      const [from, to] = range;
      return allFrom(from, to, i => {
        const part = typeNodeIdFrom(all[i]);
        return this.collectTextsOfWrittenType(part, texts);
      });
    }
    return false;
  }

  findTextsOfKey(this: Pinned<NamesFromOutside>, key: ExprId): Vec<SemaAtom> {
    const { hir, bound, analysis } = this.request;
    const text = this.findConstantText(key);
    if (text !== null) return vecOf<u32>([text]);
    const key2 = fileInSkipTypeAssertions(hir, key);
    if (hir.exprs[key2].kind.kind !== ExprKindTag.Ident) return new Vec<u32>();
    const values = findValuesOfParameter(hir, bound, analysis.decisions, key2);
    if (values !== null) {
      const all = values.all();
      const texts = pinned(new Vec<u32>());
      const found = all.every(item => {
        const constantText = this.findConstantText(item);
        if (constantText !== null) texts.push(constantText);
        return constantText !== null;
      });
      if (found) return texts.moved();
    }
    const binding = bound.binding(key2);
    if (binding.kind !== BindingTag.Symbol) return new Vec<u32>();
    const name = binding.value;
    const decls = bound.symbol(name).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return new Vec<u32>();
    const pattern = item.value;
    const boundItem = bound.patParent[pattern];
    if (boundItem.kind !== PatParentKind.Param) return new Vec<u32>();
    const parameter = boundItem.value;
    const texts = pinned(new Vec<u32>());
    const isAsWritten =
      bound.storesTo(name).length === 0 && !bound.isVisibleToEval(name) && this.collectTextsOfWrittenType(hir.params[parameter].ty, texts);
    if (isAsWritten) return texts.moved();
    return new Vec<u32>();
  }

  mayLieRightBelowObjectPrototype(this: Pinned<NamesFromOutside>, value: ExprId): boolean {
    const { hir, bound } = this.request;
    let value2: ExprId = fileInSkipTypeAssertions(hir, value);
    const kind = hir.exprs[value2].kind;
    const binding = bound.binding(value2);
    if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
      const name = binding.value;
      const bindingInitializer = bound.bindingInitializer(hir, name);
      if (bindingInitializer.kind === BindingInitializerKind.Expression) {
        const written = bindingInitializer.value;
        if (bound.storesTo(name).length === 0) value2 = fileInSkipTypeAssertions(hir, written);
      }
    }
    const kind2 = hir.exprs[value2].kind;
    if (kind2.kind !== ExprKindTag.Object) return false;
    const properties = kind2.value;
    const laysSomethingElseAbove = (property: PropId): boolean => {
      const property2 = hir.props[property];
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, property2.value)].kind;
      let isObjectOrNull: boolean;
      switch (kind.kind) {
        case ExprKindTag.Null:
        case ExprKindTag.Object:
        case ExprKindTag.Array:
        case ExprKindTag.Fn:
        case ExprKindTag.Class:
        case ExprKindTag.Regex:
          isObjectOrNull = true;
          break;
        default:
          isObjectOrNull = false;
      }
      return (
        property2.kind === PropKind.Init &&
        equalsPropKey(property2.key, { kind: PropKeyKind.Name, value: __proto__ }) &&
        property2.nameKind !== NameKind.ComputedString &&
        isObjectOrNull
      );
    };
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    return !anyFrom(from, end, i => laysSomethingElseAbove(propIdFrom(i)));
  }

  findClosedHolderAboveLiteral(this: Pinned<NamesFromOutside>, object: ExprId): BuiltinId | null {
    const { hir, bound } = this.request;
    const object2 = fileInSkipTypeAssertions(hir, object);
    if (hir.exprs[object2].kind.kind !== ExprKindTag.Ident) return null;
    const binding = bound.binding(object2);
    if (binding.kind !== BindingTag.Symbol) return null;
    const holder = binding.value;
    if (bound.storesTo(holder).length !== 0 || bound.isVisibleToEval(holder)) return null;
    const bindingInitializer = bound.bindingInitializer(hir, holder);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) {
      if (bindingInitializer.kind === BindingInitializerKind.PatternProperty) {
        const source = bindingInitializer.source;
        const findsLink = isSameList(bindingInitializer.path.all(), [__proto__], (x, y) => x === y);
        return findsLink && this.mayLieRightBelowObjectPrototype(source) ? BuiltinId.ObjectPrototype : null;
      }
      return null;
    }
    const bindingInitializerRead = bindingInitializer.value;
    const read = fileInSkipTypeAssertions(hir, bindingInitializerRead);
    const mayNameLink = (key: ExprId): boolean => {
      const constantText = this.findConstantText(key);
      return constantText === null || constantText === __proto__;
    };
    const key = fileInMemberKey(hir, read);
    const kind = hir.exprs[read].kind;
    let receiver: u32;
    let findsLink: boolean;
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const keyReceiver = key[0];
      const name = getValueOfMemberKey(key[1]);
      receiver = keyReceiver;
      findsLink = name === __proto__;
    } else if (key !== null && key[1].kind === MemberKeyKind.Computed) {
      const keyReceiver = key[0];
      const key2 = getValueOfMemberKey(key[1]);
      receiver = keyReceiver;
      findsLink = mayNameLink(key2);
    } else if (key === null && kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      const callee = this.builtins.builtinOfExpression(hir.calls[call].callee);
      const range = hir.calls[call].args.range();
      const all = hir.ids;
      const [from, to] = range;
      let operands = subarray(all, from, to);
      const builtinId = callee !== null ? canonicalId(callee) : null;
      const left = operands;
      if (left.length > 0) operands = subarray(left, 1);
      const leftReceiver = left.length > 0 ? left[0] : null;
      const left2 = operands;
      if (left2.length > 0) operands = subarray(left2, 1);
      const key2 = left2.length > 0 ? left2[0] : null;
      const left3 = operands;
      if (left3.length > 0) operands = subarray(left3, 1);
      if (builtinId !== null && builtinId === BuiltinId.ReflectGet && leftReceiver !== null && key2 !== null && left3.length === 0) {
        receiver = leftReceiver;
        findsLink = mayNameLink(key2);
      } else if (
        builtinId !== null &&
        (builtinId === BuiltinId.ObjectGetPrototypeOf || builtinId === BuiltinId.ReflectGetPrototypeOf) &&
        leftReceiver !== null &&
        key2 === null &&
        left3.length === 0
      ) {
        receiver = leftReceiver;
        findsLink = true;
      } else {
        return null;
      }
    } else {
      return null;
    }
    return findsLink && this.mayLieRightBelowObjectPrototype(receiver) ? BuiltinId.ObjectPrototype : null;
  }

  noteStoreAboveLiteral(this: Pinned<NamesFromOutside>, object: ExprId, key: ExprId): void {
    const holder = this.findClosedHolderAboveLiteral(object);
    if (holder !== null) {
      for (const item of this.findTextsOfKey(key).all()) this.namesStoredAboveLiterals.push([holder, item]);
    }
  }

  isObjectFromSomewhere(this: Pinned<NamesFromOutside>, object: ExprId): boolean {
    const { hir, bound } = this.request;
    const object2 = fileInSkipTypeAssertions(hir, object);
    if (hir.exprs[object2].kind.kind !== ExprKindTag.Ident || this.builtins.ofExpr(object2) !== null) return false;
    const binding = bound.binding(object2);
    if (binding.kind !== BindingTag.Symbol) return false;
    const holder = binding.value;
    const bindingInitializer = bound.bindingInitializer(hir, holder);
    switch (bindingInitializer.kind) {
      case BindingInitializerKind.Opaque:
      case BindingInitializerKind.PatternProperty:
        return true;
      case BindingInitializerKind.Expression: {
        const value = bindingInitializer.value;
        const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
        let holds: boolean;
        switch (kind.kind) {
          case ExprKindTag.Object:
          case ExprKindTag.Array:
          case ExprKindTag.Fn:
          case ExprKindTag.Class:
          case ExprKindTag.New:
            holds = true;
            break;
          default:
            holds = false;
        }
        return !holds;
      }
      case BindingInitializerKind.Class:
      case BindingInitializerKind.Function:
      case BindingInitializerKind.Namespace:
      case BindingInitializerKind.Enum:
      case BindingInitializerKind.EntityName:
      case BindingInitializerKind.Import:
        return false;
    }
    unreachable();
  }

  isNamespaceInSight(this: Pinned<NamesFromOutside>, object: ExprId): boolean {
    const { hir, bound, atoms } = this.request;
    const object2 = fileInSkipTypeAssertions(hir, object);
    if (!bound.isEvaluatedIdent(object2) || bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: object2 }) !== null) return false;
    const binding = bound.binding(object2);
    if (binding.kind !== BindingTag.Symbol) return false;
    const symbol = binding.value;
    const decls = bound.symbol(symbol).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (decls.length === 1 && item !== null && item.kind === DeclKind.ImportNamespace) {
      const import_ = item.value;
      return this.isImportOfOneModule(import_);
    }
    const declsItem = decls.length === 1 ? decls[0] : null;
    if (decls.length === 1 && declsItem !== null && declsItem.kind === DeclKind.Param) {
      const items = findItemsHandedToCallback(hir, bound, atoms, object2);
      if (items === null) return false;
      const range = items.range();
      const all = hir.ids;
      const [from, to] = range;
      let vecItems = subarray(all, from, to);
      if (vecItems.length === 0) return false;
      let found: boolean = true;
      for (;;) {
        const left = vecItems;
        if (left.length === 0) break;
        vecItems = subarray(left, 1);
        if (!this.isNamespaceInSight(left[0])) {
          found = false;
          break;
        }
      }
      return found;
    }
    return false;
  }

  isImportOfOneModule(this: Pinned<NamesFromOutside>, import_: ImportId): boolean {
    const analysis = this.request.analysis;
    const resolutions = this.request.resolutions;
    const site = analysis.importSiteIndex({ kind: ImportSiteKindTag.Import, value: import_ });
    const siteResolution = site !== null ? (site < resolutions.length ? resolutions[site] : null) : null;
    if (
      siteResolution !== null &&
      siteResolution.kind === SiteResolutionKind.Constant &&
      (siteResolution.value.kind === CodeResolutionKind.File || siteResolution.value.kind === CodeResolutionKind.HostModule)
    )
      return true;
    return false;
  }

  lookAtStore(this: Pinned<NamesFromOutside>, target: ExprId): void {
    const hir = this.request.hir;
    const exprId = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, target));
    if (exprId === null) return;
    const [object, key] = exprId;
    switch (key.kind) {
      case MemberKeyKind.Name: {
        const name = key.value;
        const holder = this.findClosedHolderAboveLiteral(object);
        if (holder !== null) this.namesStoredAboveLiterals.push([holder, name]);
        break;
      }
      case MemberKeyKind.Computed: {
        const key2 = key.value;
        this.noteStoreAboveLiteral(object, key2);
        break;
      }
      case MemberKeyKind.PrivateName:
        break;
    }
    let name: SemaAtom | null;
    switch (key.kind) {
      case MemberKeyKind.Name:
        name = key.value;
        break;
      case MemberKeyKind.Computed: {
        const key2 = key.value;
        name = this.findConstantText(key2);
        break;
      }
      case MemberKeyKind.PrivateName:
        name = null;
        break;
    }
    if (name !== null && this.isObjectFromSomewhere(object)) this.namesStored.push(name);
  }

  lookAtCallThatStores(this: Pinned<NamesFromOutside>, call: CallId): void {
    const hir = this.request.hir;
    const callee = this.builtins.builtinOfExpression(hir.calls[call].callee);
    const builtinId = callee !== null ? canonicalId(callee) : null;
    const stores =
      builtinId !== null &&
      (builtinId === BuiltinId.ReflectSet || builtinId === BuiltinId.ReflectDefineProperty || builtinId === BuiltinId.ObjectDefineProperty);
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let operands = subarray(all, from, to);
    const left = operands;
    if (left.length > 0) operands = subarray(left, 1);
    const leftObject = left.length > 0 ? left[0] : null;
    const left2 = operands;
    if (left2.length > 0) operands = subarray(left2, 1);
    if (!(stores && leftObject !== null && left2.length > 0)) return;
    const key = left2[0];
    this.noteStoreAboveLiteral(leftObject, key);
    const name = this.findConstantText(key);
    if (name !== null && this.isObjectFromSomewhere(leftObject)) this.namesStored.push(name);
  }

  lookAt(this: Pinned<NamesFromOutside>, expression: ExprId, kind: ExprKind): void {
    if (this.isInPackage) return;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      this.calls.push([expression, call]);
      this.lookAtCallThatStores(call);
      return;
    }
    if (kind.kind === ExprKindTag.Assign) this.lookAtStore(kind.target);
  }

  findImportOf(this: Pinned<NamesFromOutside>, symbol: SymbolId): ImportId | null {
    const hir = this.request.hir;
    const decls = this.request.bound.symbol(symbol).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (decls.length === 1 && item !== null && item.kind === DeclKind.ImportSpec) {
      const specifier = item.value;
      return hir.importSpecs[specifier].import_;
    }
    if (decls.length === 1 && (decls[0].kind === DeclKind.ImportDefault || decls[0].kind === DeclKind.ImportNamespace)) {
      const import_ = getValueOfDecl(decls[0]);
      return import_;
    }
    return null;
  }

  findRootOf(this: Pinned<NamesFromOutside>, value: ExprId): SymbolId | null {
    const { hir, bound } = this.request;
    const value2 = fileInSkipTypeAssertions(hir, value);
    const key = fileInMemberKey(hir, value2);
    const name = key !== null ? key[0] : value2;
    const name2 = fileInSkipTypeAssertions(hir, name);
    const kind = hir.exprs[name2].kind;
    const binding = bound.binding(name2);
    if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) return binding.value;
    return null;
  }

  findWhatImportsMake(this: Pinned<NamesFromOutside>): Vec<[SymbolId, ImportId]> {
    const { hir, bound } = this.request;
    const madeBy = pinned(new Vec<[u32, u32]>());
    const all = this.calls.all();
    for (const [made, call] of all) {
      const root = this.findRootOf(hir.calls[call].callee);
      const import_ = root !== null ? this.findImportOf(root) : null;
      if (import_ === null) continue;
      let value: ExprId = made;
      for (;;) {
        const parentOfExpr = bound.parentOfExpr(value);
        if (parentOfExpr.kind !== ParentKind.Expr) break;
        const parent = parentOfExpr.value;
        if (!(fileInTypeAssertionOperand(hir, parent) === value || hir.exprs[parent].kind.kind === ExprKindTag.Await)) break;
        value = parent;
      }
      const parentOfExpr = bound.parentOfExpr(value);
      if (parentOfExpr.kind === ParentKind.VarInit) {
        const declaration = parentOfExpr.value;
        const pattern = hir.varDecls[declaration].pat;
        const kind = hir.pats[pattern].kind;
        let parts: Pinned<Vec<PatId>>;
        if (kind.kind === PatKindTag.Object) {
          const properties = kind.value;
          const from = properties.start;
          const end = (properties.start + properties.len) >>> 0;
          const vec = pinned(new Vec<u32>());
          vec.reserve(Math.max(end - from, 0));
          for (let i = from; i < end; i++) vec.push(hir.patProps[patPropIdFrom(i)].value);
          parts = vec;
        } else {
          parts = vecOf([pattern]);
        }
        for (const part of parts.all()) {
          const symbolId = bound.declaredSymbol({ kind: DeclKind.Var, value: part });
          if (!symbolIdIsSome(symbolId)) continue;
          madeBy.push([symbolId, import_]);
        }
      } else if (parentOfExpr.kind === ParentKind.Expr) {
        const user = parentOfExpr.value;
        const kind = hir.exprs[user].kind;
        if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
          const { target, value: stored } = kind;
          if (stored === value) {
            const binding = bound.binding(fileInSkipTypeAssertions(hir, target));
            if (binding.kind === BindingTag.Symbol) {
              const holder = binding.value;
              madeBy.push([holder, import_]);
            }
          }
        }
      }
    }
    sharedSortByKey(madeBy.all(), it => it[0], u32Cmp);
    madeBy.dedup((x, y) => x[0] === y[0]);
    return madeBy.moved();
  }

  findSiteOfFile(this: Pinned<NamesFromOutside>, import_: ImportId): u32 | null {
    const analysis = this.request.analysis;
    const resolutions = this.request.resolutions;
    const site = analysis.importSiteIndex({ kind: ImportSiteKindTag.Import, value: import_ });
    if (site === null) return null;
    const siteResolution = site < resolutions.length ? resolutions[site] : null;
    if (
      siteResolution !== null &&
      siteResolution.kind === SiteResolutionKind.Constant &&
      siteResolution.value.kind === CodeResolutionKind.File
    ) {
      const file = siteResolution.value.value;
      if (file.hostModule === null) return site >>> 0;
    }
    return null;
  }

  findTextsPassed(this: Pinned<NamesFromOutside>): Vec<[u32, SemaAtom]> {
    const { hir, bound } = this.request;
    const madeBy = pinned(this.findWhatImportsMake());
    const sourceOf2 = (symbol: SymbolId): ImportId | null => {
      const made = searchBy(madeBy.all(), x => symbolIdCmp(x[0], symbol));
      const importOf = this.findImportOf(symbol);
      if (importOf !== null) return importOf;
      const result = made instanceof ThrownUsize ? null : made;
      return result !== null ? madeBy.room[result][1] : null;
    };
    const isParameter = (symbol: SymbolId): boolean => {
      const decls = bound.symbol(symbol).decls;
      const item = decls.length === 1 ? decls[0] : null;
      if (decls.length === 1 && item !== null && item.kind === DeclKind.Param) return true;
      return false;
    };
    const handedToCalls = pinned(new Vec<u32>());
    const all = this.calls.all();
    for (const [, call] of all) {
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const operand = exprIdFrom(ids[i]);
        const rootOf = this.findRootOf(operand);
        const import_ = rootOf !== null ? sourceOf2(rootOf) : null;
        if (import_ !== null && !handedToCalls.all().includes(import_)) handedToCalls.push(import_);
      }
    }
    const passed = pinned(new Vec<[u32, u32]>());
    const seen = pinned(HashSet.default2<[u32, SemaAtom], typeof OfU32AndAtomAtom>(OfU32AndAtomAtom));
    const all2 = this.calls.all();
    for (const [, call] of all2) {
      const root = this.findRootOf(hir.calls[call].callee);
      if (root === null) continue;
      const import_ = sourceOf2(root);
      let imports: Lasting<ImportId[]>;
      if (import_ !== null) imports = [import_];
      else if (import_ === null && isParameter(root)) imports = handedToCalls.all();
      else continue;
      for (const site of imports) {
        const site2 = this.findSiteOfFile(site);
        if (site2 === null) continue;
        const range = hir.calls[call].args.range();
        const ids = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const text = this.findConstantText(exprIdFrom(ids[i]));
          if (text === null) continue;
          if (seen.insert([site2, text])) passed.push([site2, text]);
        }
      }
    }
    return passed.moved();
  }

  isLeftAsWritten(this: Pinned<NamesFromOutside>, holder: SymbolId, arrivedBy: ExprId): boolean {
    const { hir, bound, atoms } = this.request;
    const text = bound.symbol(holder).name;
    const end = hir.exprs.length;
    let found: boolean = true;
    for (let item = 0; item < end; item++) {
      const holds = item !== arrivedBy && holdsFor(hir.exprs[item].kind, kind => kind.kind === ExprKindTag.Ident && kind.value === text);
      if (!(holds && bound.isEvaluatedIdent(item) && equalsBinding(bound.binding(item), { kind: BindingTag.Symbol, value: holder })))
        continue;
      const f = (mention: ExprId): boolean => {
        const mention2 = findOutermostAssertion(this.request, mention);
        const parentOfExpr = bound.parentOfExpr(mention2);
        if (parentOfExpr.kind !== ParentKind.Expr) {
          if (parentOfExpr.kind === ParentKind.Stmt) {
            const walk = parentOfExpr.value;
            const kind = hir.stmts[walk].kind;
            if (kind.kind === StmtKindTag.ForOf && kind.expr === mention2) return true;
            return false;
          }
          return false;
        }
        const read = parentOfExpr.value;
        const exprId = fileInMemberKey(hir, read);
        if (exprId === null) {
          if (hir.exprs[read].kind.kind === ExprKindTag.Spread) return true;
          return false;
        }
        const [object, key] = exprId;
        if (object !== mention2) return false;
        const boundParentOfExpr = bound.parentOfExpr(read);
        if (boundParentOfExpr.kind === ParentKind.Expr) {
          const user = boundParentOfExpr.value;
          const kind = hir.exprs[user].kind;
          switch (kind.kind) {
            case ExprKindTag.Call: {
              const call = kind.value;
              if (hir.calls[call].callee === read) {
                if (key.kind === MemberKeyKind.Name) {
                  const method = key.value;
                  const memberOf = findMemberOf(BuiltinId.ArrayPrototype, atoms, method);
                  if (memberOf !== null && leavesItsListAsItIs(memberOf)) return true;
                }
                return false;
              }
              break;
            }
            case ExprKindTag.Assign:
              return kind.target !== read;
            case ExprKindTag.Unary: {
              const op = kind.op;
              let holds: boolean;
              switch (op) {
                case UnOp.Delete:
                case UnOp.PreInc:
                case UnOp.PreDec:
                case UnOp.PostInc:
                case UnOp.PostDec:
                  holds = true;
                  break;
                default:
                  holds = false;
              }
              return !holds;
            }
            case ExprKindTag.Dot:
            case ExprKindTag.Index:
            case ExprKindTag.New:
              return false;
          }
          return true;
        }
        return true;
      };
      if (!f(item)) {
        found = false;
        break;
      }
    }
    return found;
  }

  follow(this: Pinned<NamesFromOutside>, state: Pinned<Following>, value: ExprId): Read {
    const value2 = fileInSkipTypeAssertions(this.request.hir, value);
    const result = state.onTheWay.all().find(item => item[0] === value2) ?? null;
    if (result !== null) {
      const path = result[1];
      const addsNothing = isSameList(path.all(), state.path.all(), (x, y) => equalsStep(x, y)) && state.sumsBeingFilled === 0;
      if (addsNothing) return Read.Whole;
      return Read.NotRead;
    }
    const path = pinned(state.path.clone());
    state.onTheWay.push([value2, path.clone()]);
    const read = this.followByKind(state, value2);
    if (state.onTheWay.length > 0) state.onTheWay.pop();
    state.path.become(path);
    return read;
  }

  followByKind(this: Pinned<NamesFromOutside>, state: Pinned<Following>, value: ExprId): Read {
    const { hir, atoms } = this.request;
    const item = state.path.length === 1 ? state.path.room[0] : null;
    if (state.path.length === 0 || (state.path.length === 1 && item !== null && item.kind === StepKind.Row && item.value === 0)) {
      const text = this.findConstantText(value);
      if (text !== null) {
        state.texts.push(text);
        return Read.Whole;
      }
      const set = state.known.of(value);
      if (set.length !== 0) {
        for (const item of set) {
          const atom = item.kind === ConstantKind.String ? item.value : null;
          if (atom === null) continue;
          state.texts.push(atom);
        }
        return Read.Whole;
      }
    }
    const kind = hir.exprs[value].kind;
    arm: {
      switch (kind.kind) {
        case ExprKindTag.Ident:
          return this.followName(state, value);
        case ExprKindTag.Array: {
          const items = kind.value;
          const isWritten = (it: ExprId): boolean => {
            const kind = hir.exprs[it].kind;
            return !(kind.kind === ExprKindTag.Spread || kind.kind === ExprKindTag.Missing);
          };
          const step = state.path.length > 0 ? state.path.pop() : null;
          if (step !== null && step.kind === StepKind.AnyElement) {
            let read = Read.Whole;
            const range = items.range();
            const all = hir.ids;
            const [from, to] = range;
            for (let i = from; i < to; i++) {
              const item = exprIdFrom(all[i]);
              const other: Read = read;
              const kind = hir.exprs[item].kind;
              let namesFromOutsideRead: Read;
              if (kind.kind === ExprKindTag.Missing) {
                namesFromOutsideRead = Read.NotRead;
              } else if (kind.kind === ExprKindTag.Spread) {
                const list = kind.value;
                state.path.push({ kind: StepKind.AnyElement });
                const read = this.follow(state, list);
                if (state.path.length > 0) state.path.pop();
                namesFromOutsideRead = read;
              } else {
                namesFromOutsideRead = this.follow(state, item);
              }
              read = readCmp(namesFromOutsideRead, other) < 0 ? other : namesFromOutsideRead;
            }
            return read;
          }
          let place: usize | null;
          if (step !== null && step.kind === StepKind.Row) {
            place = step.value;
          } else if (step !== null && step.kind === StepKind.Member) {
            const stepPlace = step.value;
            const bytes = atoms.bytes(stepPlace);
            place = isUtf8(bytes) ? parseUsize(latin1(bytes), 10) : null;
          } else {
            place = null;
          }
          if (place !== null) {
            const place2: usize | null = place;
            const [from, to]: [usize, usize] = items.range();
            const range = items.range();
            const ids = hir.ids;
            const [rangeFrom, rangeTo] = range;
            const from2 = rangeFrom + place2;
            const exprId: [usize, ExprId] | null = from2 < rangeTo ? [place2, exprIdFrom(ids[from2])] : null;
            if (exprId !== null) {
              const [place, item] = exprId;
              const range = items.range();
              const all = hir.ids;
              const [from, to] = range;
              const count = Math.min(to - from, place + 1);
              if (allFrom(0, count, i => isWritten(exprIdFrom(all[from + i])))) return this.follow(state, item);
            }
          }
          return Read.NotRead;
        }
        case ExprKindTag.Object: {
          const properties = kind.value;
          if (state.path.length > 0 && equalsStep(state.path.room[state.path.length - 1], { kind: StepKind.Row, value: 0 }))
            state.path.length > 0 ? state.path.pop() : null;
          const step = state.path.length > 0 ? state.path.pop() : null;
          if (!(step !== null && step.kind === StepKind.Member)) return Read.NotRead;
          const name = step.value;
          let value: ExprId | null = null as u32 | null;
          const from = properties.start;
          const end = (properties.start + properties.len) >>> 0;
          for (let i = from; i < end; i++) {
            const property = hir.props[propIdFrom(i)];
            const { kind: x, key: x2 } = property;
            if ((x === PropKind.Init || x === PropKind.Shorthand) && x2.kind === PropKeyKind.Name && x2.value === name) {
              value = property.value;
            } else {
              if (x2.kind === PropKeyKind.Name) {
                const key = x2.value;
                if (key !== name && property.kind !== PropKind.Spread) continue;
              }
              return Read.NotRead;
            }
          }
          return value !== null ? this.follow(state, value) : Read.NotRead;
        }
        case ExprKindTag.Template:
          if (state.path.length === 0) break arm;
          break;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Add && state.path.length === 0) break arm;
          break;
        case ExprKindTag.Call: {
          const call = kind.value;
          return this.followCall(state, call);
        }
      }
      const key = fileInMemberKey(hir, value);
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const object = key[0];
        const name = getValueOfMemberKey(key[1]);
        state.path.push({ kind: StepKind.Member, value: name });
        return this.follow(state, object);
      }
      if (key !== null && key[1].kind === MemberKeyKind.Computed) {
        const object = key[0];
        state.path.push({ kind: StepKind.AnyElement });
        return this.follow(state, object);
      }
      return Read.NotRead;
    }
    return this.followSum(state, value);
  }

  followName(this: Pinned<NamesFromOutside>, state: Pinned<Following>, mention: ExprId): Read {
    const { hir, bound, atoms } = this.request;
    const binding = bound.binding(mention);
    if (binding.kind !== BindingTag.Symbol) return Read.NotRead;
    const name = binding.value;
    const decls = bound.symbol(name).decls;
    if (!(decls.length === 1 && (decls[0].kind === DeclKind.Var || decls[0].kind === DeclKind.Param))) return Read.NotRead;
    let pattern: PatId = getValueOfDecl(decls[0]);
    if (
      bound.storesTo(name).length !== 0 ||
      bound.isVisibleToEval(name) ||
      !bound.isEvaluatedIdent(mention) ||
      bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: mention }) !== null ||
      !(state.path.length === 0 || this.isLeftAsWritten(name, mention))
    )
      return Read.NotRead;
    const isWholeParameter = bound.patParent[pattern].kind === PatParentKind.Param;
    let top: PatParent;
    for (;;) {
      const boundTop = bound.patParent[pattern];
      if (boundTop.kind === PatParentKind.Elem) {
        const { first: above, second: element } = boundTop;
        const kind = hir.pats[above].kind;
        if (kind.kind !== PatKindTag.Array) return Read.NotRead;
        const elements = kind.value;
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        const place = positionFrom(from, end, i => patElemIdFrom(i) === element);
        if (place === null) return Read.NotRead;
        if (hir.patElems[element].isRest || exprIdIsSome(hir.patElems[element].default_)) return Read.NotRead;
        const atomsPlace = atoms.intern(bytesOf(String(place)));
        state.path.push({ kind: StepKind.Member, value: atomsPlace });
        pattern = above;
      } else if (boundTop.kind === PatParentKind.Prop) {
        const { first: above, second: property } = boundTop;
        const bindingKey = fileInRuntimeBindingKey(hir, property);
        if (bindingKey.kind !== PropKeyKind.Name) return Read.NotRead;
        const key = bindingKey.value;
        if (hir.patProps[property].isRest || exprIdIsSome(hir.patProps[property].default_)) return Read.NotRead;
        state.path.push({ kind: StepKind.Member, value: key });
        pattern = above;
      } else {
        top = boundTop;
        break;
      }
    }
    const patParent = top as PatParent;
    if (patParent.kind === PatParentKind.Var) {
      const declaration = patParent.value;
      const statement = bound.varStmt[declaration];
      const parentOfStmt = bound.parentOfStmt(statement);
      if (parentOfStmt.kind === ParentKind.Stmt) {
        const above = parentOfStmt.value;
        const kind = hir.stmts[above].kind;
        if (kind.kind === StmtKindTag.ForOf) {
          const left = kind.left;
          const expr = kind.expr;
          if (left === statement) {
            state.path.push({ kind: StepKind.AnyElement });
            return this.follow(state, expr);
          }
        }
        if (kind.kind === StmtKindTag.ForIn && kind.left === statement) return Read.NotRead;
      }
      const value = exprIdSome(hir.varDecls[declaration].init);
      if (value !== null) return this.follow(state, value);
      return Read.NotRead;
    }
    if (patParent.kind === PatParentKind.Param) {
      const parameter = patParent.value;
      return this.followParameter(state, mention, parameter, isWholeParameter);
    }
    return Read.NotRead;
  }

  followParameter(
    this: Pinned<NamesFromOutside>,
    state: Pinned<Following>,
    mention: ExprId,
    parameter: ParamId,
    isWholeParameter: boolean,
  ): Read {
    const { hir, bound, analysis, atoms } = this.request;
    if (isWholeParameter) {
      const values = findValuesOfParameter(hir, bound, analysis.decisions, mention);
      if (values !== null) {
        const all = values.all();
        let read = Read.Whole;
        for (const value of all) {
          const namesFromOutsideRead = this.follow(state, value);
          read = readCmp(namesFromOutsideRead, read) < 0 ? read : namesFromOutsideRead;
          if (read === Read.NotRead) break;
        }
        return read;
      }
    }
    const function_ = bound.paramFn[parameter];
    const callThatTakesCallback = findCallThatTakesCallback(hir, bound, parameter);
    if (callThatTakesCallback === null) return Read.FromOutside;
    const [call, callback] = callThatTakesCallback;
    const self = hir.fns[function_].params;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    const place = positionFrom(from, end, i => paramIdFrom(i) === parameter);
    const isAsHanded = exprIdIsNone(hir.params[parameter].default_) && (hir.params[parameter].flags & FLAGS_REST) === 0;
    if (!(place !== null && isAsHanded)) return Read.NotRead;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const key = fileInMemberKey(hir, callee);
    const kind = hir.exprs[callee].kind;
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const list = key[0];
      const method = getValueOfMemberKey(key[1]);
      if (place === 0) {
        const memberOf = findMemberOf(BuiltinId.ArrayPrototype, atoms, method);
        if (memberOf !== null && handsEachItemToCallback(memberOf)) {
          const [from2, to]: [usize, usize] = hir.calls[call].args.range();
          const range = hir.calls[call].args.range();
          const ids = hir.ids;
          const [rangeFrom, rangeTo] = range;
          if (rangeFrom < rangeTo && exprIdFrom(ids[rangeFrom]) === callback) {
            state.path.push({ kind: StepKind.AnyElement });
            return this.follow(state, list);
          }
        }
      }
    }
    if (key === null && kind.kind === ExprKindTag.Call) {
      const inFront = kind.value;
      const range = hir.calls[inFront].args.range();
      const all = hir.ids;
      const [rangeFrom, to] = range;
      let operands = subarray(all, rangeFrom, to);
      const left = operands;
      if (left.length > 0) operands = subarray(left, 1);
      const rows = left.length > 0 ? left[0] : null;
      const left2 = operands;
      if (left2.length > 0) operands = subarray(left2, 1);
      if (!(rows !== null && left2.length === 0)) return Read.NotRead;
      state.path.push({ kind: StepKind.Row, value: place >>> 0 });
      state.path.push({ kind: StepKind.AnyElement });
      return this.follow(state, rows);
    }
    return Read.NotRead;
  }

  followApart(this: Pinned<NamesFromOutside>, state: Pinned<Following>, value: ExprId): [Read, Pinned<Vec<SemaAtom>>] {
    const path = pinned(state.path.taken());
    const texts = pinned(state.texts.taken());
    const read = this.follow(state, value);
    state.path.become(path);
    const old = pinned(state.texts.moved());
    state.texts.become(texts);
    return [read, old];
  }

  followCall(this: Pinned<NamesFromOutside>, state: Pinned<Following>, call: CallId): Read {
    const { hir, atoms } = this.request;
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let operands = subarray(all, from, to);
    const left = operands;
    if (left.length > 0) operands = subarray(left, 1);
    const at = left.length > 0 ? left[0] : null;
    const left2 = operands;
    if (left2.length > 0) operands = subarray(left2, 1);
    if (!(at !== null && left2.length === 0)) return Read.NotRead;
    const callee = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, hir.calls[call].callee));
    if (callee !== null && callee[1].kind === MemberKeyKind.Name) {
      const list = callee[0];
      const method = getValueOfMemberKey(callee[1]);
      if (
        findMemberOf(BuiltinId.ArrayPrototype, atoms, method) === BuiltinId.ArrayPrototypeFilter &&
        state.path.length > 0 &&
        state.path.room[state.path.length - 1].kind === StepKind.AnyElement
      )
        return this.follow(state, list);
    }
    const at2 = this.findConstantText(at);
    const item = state.path.length === 1 ? state.path.room[0] : null;
    if (!(
      callee !== null &&
      callee[1].kind === MemberKeyKind.Name &&
      at2 !== null &&
      state.path.length === 1 &&
      item !== null &&
      item.kind === StepKind.AnyElement
    ))
      return Read.NotRead;
    const whole = callee[0];
    const method = getValueOfMemberKey(callee[1]);
    const method2 = findMemberOf(BuiltinId.StringPrototype, atoms, method);
    if (method2 !== BuiltinId.StringPrototypeSplit || atoms.bytes(at2).length === 0) return Read.NotRead;
    const [read, wholes]: [Read, Pinned<Vec<SemaAtom>>] = this.followApart(state, whole);
    if (read !== Read.Whole) return Read.NotRead;
    for (const whole of wholes.all()) {
      const whole2 = pinned(Buf.of(atoms.bytes(whole)));
      const pieces = split(whole2.bytes(), atoms.bytes(at2));
      for (let next = pieces.iteratorNext(); next !== null; next = pieces.iteratorNext()) state.texts.push(atoms.intern(next));
    }
    return Read.Whole;
  }

  followSum(this: Pinned<NamesFromOutside>, state: Pinned<Following>, text: ExprId): Read {
    const { hir, atoms } = this.request;
    const parts = pinned(new Vec<u32 | ThrownExprId>());
    const kind = hir.exprs[text].kind;
    if (kind.kind === ExprKindTag.Template) {
      const exprs = kind.exprs;
      const range = fileInTemplateTexts(hir, exprs).range();
      const all = hir.ids;
      const [from, to] = range;
      const vec: Pinned<Vec<SemaAtom>> = new Vec<u32>();
      vec.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) vec.push(atomFrom(all[i]));
      let between = vec.all();
      const left = between;
      if (left.length > 0) between = subarray(left, 1);
      const atom: SemaAtom | ThrownExprId | null = left.length > 0 ? left[0] : null;
      if (atom !== null) parts.push(atom);
      const exprsRange = exprs.range();
      const ids = hir.ids;
      const [exprsRangeFrom, exprsRangeTo] = exprsRange;
      const count = Math.min(exprsRangeTo - exprsRangeFrom, between.length);
      for (let i = 0; i < count; i++) {
        const hole = exprIdFrom(ids[exprsRangeFrom + i]);
        const behind = between[i];
        parts.pushAll(new ThrownExprId(hole), behind);
      }
    } else if (kind.kind === ExprKindTag.Binary) {
      const { left, right } = kind;
      parts.pushAll(new ThrownExprId(left), new ThrownExprId(right));
    } else {
      return Read.NotRead;
    }
    let joined: Pinned<Vec<Pinned<Buf>>> = vecOf([new Buf()]);
    for (const part of parts.all()) {
      if (!(part instanceof ThrownExprId) && atomIsNone(part)) return Read.NotRead;
      let fillings: Pinned<Vec<SemaAtom>>;
      if (!(part instanceof ThrownExprId)) {
        fillings = vecOf([part]);
      } else {
        if (!(part instanceof ThrownExprId)) unreachable();
        const hole = part.error;
        state.sumsBeingFilled++;
        const [read, fillings2]: [Read, Pinned<Vec<SemaAtom>>] = this.followApart(state, hole);
        state.sumsBeingFilled--;
        if (read !== Read.Whole) return Read.NotRead;
        fillings = fillings2;
      }
      if (joined.length > 1 && fillings.length > 1) return Read.NotRead;
      const bufs = joined.all();
      const vec = pinned(new Vec<Pinned<Buf>>());
      for (const part of bufs) {
        for (const filling of fillings.all()) vec.push(concat(part.bytes(), atoms.bytes(filling)));
      }
      joined = vec;
    }
    for (const item of joined.all()) state.texts.push(atoms.intern(item.bytes()));
    return Read.Whole;
  }

  finish(this: Pinned<NamesFromOutside>, found: Pinned<FileOfRun>): void {
    const { hir, bound, analysis, atoms } = this.request;
    found.textsPassed.become(this.findTextsPassed());
    const known = pinned(KnownSets.new(hir, bound, analysis.decisions, atoms));
    for (const spy of this.builtins.spyCalls) {
      if (spy.name !== null || analysis.decisions.isDeadExpr(spy.call) || this.isNamespaceInSight(spy.object)) continue;
      const state = pinned(
        new Following(
          known,
          /* path */ new Vec<Step>(),
          /* onTheWay */ new Vec<[u32, Pinned<Vec<Step>>]>(),
          /* sumsBeingFilled */ 0,
          /* texts */ new Vec<u32>(),
        ),
      );
      const kind = hir.exprs[spy.call].kind;
      let name: ExprId | null;
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const range = hir.calls[call].args.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        const from2 = rangeFrom + 1;
        name = from2 < to ? exprIdFrom(ids[from2]) : null;
      } else {
        name = null;
      }
      let read: Read;
      if (name !== null) {
        const name2 = name;
        read = this.follow(state, name2);
      } else {
        read = Read.NotRead;
      }
      found.spiesUnderNamesFromOutside ||= read === Read.FromOutside;
      found.spiesUnderNamesThatNobodyReads ||= read === Read.NotRead;
      if (read !== Read.NotRead) {
        found.spiesRead.push(spy.call);
        found.namesOfSpiesRead.add(state.texts.all());
      }
    }
    sharedSortUnstableByKey(this.namesStored.all(), name => name, u32Cmp);
    this.namesStored.dedup((x, y) => x === y);
    found.namesStoredOnUnknownObjects.become(this.namesStored);
    found.namesStoredAboveLiterals.become(this.namesStoredAboveLiterals);
  }
}

class NamesOfHelpers implements Value {
  constructor(
    readonly names: Pinned<Vec<SemaAtom>>,
    readonly textsPassed: Pinned<Vec<usize>>,
  ) {}
}

function findHelpersBehind(files: Files, taker: FileId, helpers: Lasting<FileId[]>): Vec<usize> {
  const reached = pinned(vecOf<u32>([taker]));
  let lookedAt: usize = 0;
  for (;;) {
    if (lookedAt >= reached.length) break;
    const file = reached.room[lookedAt];
    lookedAt++;
    const compiled = filesCompiled(files, file);
    if (compiled === null) continue;
    const all = compiled.analysis.importSites;
    const codeAnswers = compiled.codeAnswers;
    const count = Math.min(all.length, codeAnswers.length);
    for (let i = 0; i < count; i++) {
      const site = all[i];
      const answer = codeAnswers[i];
      const kind = site.kind;
      if (
        (kind.kind === ImportSiteKindTag.ExportFrom || kind.kind === ImportSiteKindTag.ExportStar) &&
        answer.kind === CodeAnswerKind.File
      ) {
        const again3 = answer.value;
        if (!reached.all().includes(again3)) reached.push(again3);
      }
    }
  }
  const all = reached.all();
  const vec = pinned(new Vec<usize>());
  for (const item of all) {
    const result = searchBy(helpers, x => fileIdCmp(x, item));
    if (!!(result instanceof ThrownUsize)) continue;
    vec.push(result);
  }
  return vec.moved();
}

export function settleNamesOfHelpers(files: Files, helpers: Lasting<FileId[]>): NamesOfHelpers {
  const settled = new NamesOfHelpers(new Vec<u32>(), vecOf(filled(helpers.length, 0)));
  if (helpers.length === 0) return settled;
  const helpersBehind = pinned(HashMap.default2<FileId, Pinned<Vec<usize>>, typeof OfFileId>(OfFileId));
  for (const file of files.codeGraph.compiledFiles) {
    const source = parsedSource(files, file);
    if (source === null) continue;
    const compiledModule = filesCompiled(files, file);
    const answers: Lasting<CodeAnswer[]> = compiledModule !== null ? compiledModule.codeAnswers : [];
    const all = source.ofRun.textsPassed.all();
    for (const [site, text] of all) {
      const codeAnswer: CodeAnswer | null = site < answers.length ? answers[site] : null;
      if (!(codeAnswer !== null && codeAnswer.kind === CodeAnswerKind.File)) continue;
      const taker = codeAnswer.value;
      const behind2 = helpersBehind.getOrInsertWith(taker, () => findHelpersBehind(files, taker, helpers));
      for (const position of behind2.all()) settled.textsPassed.room[position]++;
      if (behind2.length !== 0) settled.names.push(text);
    }
  }
  return settled;
}
