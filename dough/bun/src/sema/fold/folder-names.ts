"use on demand";
"use among threads";
import { ThrownUsize, allFrom, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Pulled, Vec, pinned, searchBy, sortPart } from "../../../rust/vec.ts";
import { letters } from "dough";
import "../../model/rustc-hash.ts";
import { ATOM_NONE, KNOWN_Infinity, KNOWN_NaN, KNOWN_undefined, type SemaAtom, hot, main } from "../atom.ts";
import { DeclKind, PatParentKind, ScopeKindTag, type SymbolId, symbolIdCmp, symbolIdSome } from "../bind/index.ts";
import { type Binding, BindingInitializerKind, BindingKind, BindingTag, CommonJsVariable } from "../bind/runtime.ts";
import { ConstantKind, DecisionKind, FoldedValueKind, decisionOfData } from "../fold.ts";
import { ValueKind, valueFrom } from "./evaluate.ts";
import {
  Effects,
  FOLDED_UNKNOWN,
  Folded,
  conditionsInsert,
  copyCondition,
  decide,
  foldedValue,
  folderFolded,
  parentExpr,
} from "./folder.ts";
import { foldLoaderName, noteLoaderValue } from "./folder-commonjs.ts";
import { foldEnumMemberNamed, foldEnumMemberRead, noteConstantOfEnumMember } from "./folder-enums.ts";
import { foldImportRead, foldImportedMember } from "./folder-imports.ts";
import { foldReadOutOfLiteral } from "./folder-members.ts";
import {
  DefinePath,
  type DefineRoot,
  DefineRootKind,
  DefineValueKind,
  LINK_FORM_DOT,
  LinkForm,
  PathState,
  type RuntimeValueKind,
  StoredByMocksKind,
} from "./inputs.ts";
import type { Folder } from "./known-to-bun-run.ts";
import { RunOrder } from "./run-order.ts";
import {
  Chain,
  type ExprId,
  ExprKindTag,
  FLAGS_REST,
  UnOp,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInIsInKnownEvaluation,
  paramIdFrom,
} from "../hir.ts";
import { DataValueKind } from "../hir-from-data.ts";
import {
  MemberKeyKind,
  fileInIsNameResolvedByTranspiler,
  fileInIsWrittenInBrackets,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../hir/expr-flags.ts";
import { isInWithScope } from "../import-sites/call-sites.ts";
import { settledMainModuleOperand } from "../module-format/main-module.ts";
import { NodeDataKind } from "../node.ts";
import { positionSetContains, positionSetInsert } from "../util.ts";

export function foldIdent(self: Pinned<Folder>, e: ExprId, name: SemaAtom): Folded {
  const binding = self.bound.binding(e);
  const isBoundThroughNameInPlace = folderIsBoundThroughNameInPlace(self, binding, name);
  if (isBoundThroughNameInPlace) {
    const root = self.inputs.root({ kind: DefineRootKind.Global, value: name });
    if (root !== null) {
      const withValueOf = self.inputs.withValueOf(root);
      if (withValueOf !== null && withValueOf.kind === DefineValueKind.GlobalPath && withValueOf.value.length >= 2) {
        const path = withValueOf.value;
        return decide(self, e, { kind: DecisionKind.GlobalPath, value: path });
      }
    }
  }
  {
    switch (binding.kind) {
      case BindingTag.Free:
        if (isDefineRoot(self, e) && !isBoundThroughNameInPlace) break;
        return FOLDED_UNKNOWN;
      case BindingTag.CommonJs:
        if (
          (binding.value === CommonJsVariable.Require ||
            binding.value === CommonJsVariable.Filename ||
            binding.value === CommonJsVariable.Dirname) &&
          isDefineRoot(self, e) &&
          !isBoundThroughNameInPlace
        )
          break;
        return foldLoaderName(self, e);
      case BindingTag.Symbol: {
        const symbol = binding.value;
        return foldSymbolRead(self, e, symbol);
      }
      case BindingTag.Arguments:
        return FOLDED_UNKNOWN;
    }
    const root = self.inputs.root({ kind: DefineRootKind.Global, value: name });
    const root2 = root !== null && mayBeReplaced(self, e, name) ? root : null;
    const state =
      root2 !== null
        ? new PathState(
            root2.node,
            root2.hasOptionalLink,
            root2.endsWithIndex,
            root2.isDropped,
            /* hasDynamicRoot */ !hasStaticLookup(self, e),
          )
        : null;
    const folded = tryDecideDefine(self, e, state);
    if (folded !== null) return folded;
    return foldLoaderName(self, e);
  }
}

function mayBeReplaced(self: Pinned<Folder>, e: ExprId, name: SemaAtom): boolean {
  return (
    !fileInIsInKnownEvaluation(self.hir, self.hir.exprs[e].pos) ||
    ((name === KNOWN_undefined || name === KNOWN_NaN || name === KNOWN_Infinity) && hasStaticLookup(self, e))
  );
}

function foldSymbolRead(self: Pinned<Folder>, e: ExprId, symbol: SymbolId): Folded {
  const kind = self.bound.bindingKind(symbol);
  if (kind === BindingKind.Import) {
    if (isProcessImport(self, symbol) && isDefineRoot(self, e) && !fileInIsInKnownEvaluation(self.hir, self.hir.exprs[e].pos)) {
      const root: DefineRoot = { kind: DefineRootKind.Global, value: self.atoms.intern(letters("process")) };
      const root2 = self.inputs.root(root);
      const state =
        root2 !== null
          ? new PathState(
              root2.node,
              /* hasOptionalLink */ true,
              root2.endsWithIndex,
              root2.isDropped,
              /* hasDynamicRoot */ !hasStaticLookup(self, e),
            )
          : null;
      return tryDecideDefine(self, e, state) ?? FOLDED_UNKNOWN;
    }
    const folded = foldImportRead(self, e, symbol);
    if (folded !== null) return folded;
  }
  const holds = kind === BindingKind.Parameter && !(searchBy(namesOfUndefined(self), x => symbolIdCmp(x, symbol)) instanceof ThrownUsize);
  if (holds && hasStaticLookup(self, e) && !isAssignmentTarget(self, e) && !isDeleteOperand(self, e)) {
    self.markFoldedByBuildAlone(e);
    return decide(self, e, { kind: DecisionKind.Constant, value: { kind: ConstantKind.Undefined } });
  }
  const folded = foldEnumMemberNamed(self, e, symbol);
  if (folded !== null) return folded;
  return foldConstRead(self, e, symbol, kind);
}

/** Parameters that no argument is passed for. */
function namesOfUndefined(folderFolder: Pinned<Folder>): Lasting<SymbolId[]> {
  if (folderFolder.namesOfUndefined === null) {
    const { hir, bound } = folderFolder;
    const names = pinned(new Vec<u32>());
    const end = hir.fns.length;
    for (let function_ = 0; function_ < end; function_++) {
      const call = bound.getImmediatelyInvokedFunctionExpression(hir, function_);
      if (call !== null && hir.calls[call].args.len < hir.fns[function_].params.len) {
        const self = hir.fns[function_].params;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i = from; i < end; i++) {
          const symbolId = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Param, value: hir.params[paramIdFrom(i)].pat }));
          if (symbolId === null) continue;
          if (!isParameterWithoutArgument(folderFolder, symbolId)) continue;
          names.push(symbolId);
        }
      }
    }
    sortPart(names.room, 0, names.length, (x, y) => symbolIdCmp(x, y));
    folderFolder.namesOfUndefined = names;
  }
  return folderFolder.namesOfUndefined.all();
}

/** The only call of the function stands where the function is written, and passes fewer arguments. */
function isParameterWithoutArgument(folderFolder: Pinned<Folder>, symbol: SymbolId): boolean {
  const { hir, bound } = folderFolder;
  const decls = bound.symbol(symbol).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return false;
  const pattern = item.value;
  const boundItem = bound.patParent[pattern];
  if (boundItem.kind !== PatParentKind.Param) return false;
  const parameter = boundItem.value;
  const function_ = bound.paramFn[parameter];
  const record = hir.params[parameter];
  if (
    exprIdIsSome(record.default_) ||
    (record.flags & FLAGS_REST) !== 0 ||
    !bound.isCalledOnlyWhereWritten(hir, function_) ||
    !bound.isStableBinding(symbol)
  )
    return false;
  const call = bound.getImmediatelyInvokedFunctionExpression(hir, function_);
  if (call === null) return false;
  const call2 = hir.calls[call];
  const self = hir.fns[function_].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  const index = positionFrom(from, end, i => paramIdFrom(i) === parameter);
  if (index === null) return false;
  const self2 = hir.fns[function_].params;
  const fromStart = self2.start;
  const end2 = (self2.start + self2.len) >>> 0;
  const count = Math.min(end2 - fromStart, index);
  let holds = call2.chain === Chain.No;
  if (holds) {
    const range = call2.args.range();
    const all = hir.ids;
    const [rangeFrom, to] = range;
    holds = !anyFrom(rangeFrom, to, i => {
      const argument = exprIdFrom(all[i]);
      return hir.exprs[argument].kind.kind === ExprKindTag.Spread;
    });
  }
  return (
    holds &&
    call2.args.len <= index &&
    allFrom(0, count, i => {
      const it = paramIdFrom(fromStart + i);
      const name = bound.declaredSymbol({ kind: DeclKind.Param, value: hir.params[it].pat });
      return exprIdIsNone(hir.params[it].default_) && symbolIdSome(name) !== null;
    })
  );
}

function folderIsBoundThroughNameInPlace(self: Pinned<Folder>, binding: Binding, name: SemaAtom): boolean {
  const written = new DefinePath({ kind: DefineRootKind.Global, value: name }, []);
  if (!self.inputs.namesInPlace.some(x => x.path.equals(written))) return false;
  switch (binding.kind) {
    case BindingTag.Free:
      return false;
    case BindingTag.Symbol: {
      const symbol = binding.value;
      return self.bound.symbol(symbol).name !== name;
    }
    case BindingTag.Arguments:
    case BindingTag.CommonJs:
      return true;
  }
}

function isProcessImport(self: Pinned<Folder>, symbol: SymbolId): boolean {
  if (self.bound.bindingKind(symbol) !== BindingKind.Import) return false;
  const { hir, bound } = self;
  if (self.processImports === null) {
    const module = self.atoms.intern(letters("node:process"));
    const all = hir.imports;
    const count = all.length;
    const processImports = pinned(new Vec<u32>());
    for (let item = 0; item < count; item++) {
      const import_ = all[item];
      if (!(import_.spec === module && !import_.typeOnly && import_.default_ !== ATOM_NONE)) continue;
      processImports.push(bound.declaredSymbol({ kind: DeclKind.ImportDefault, value: item }));
    }
    self.processImports = processImports;
  }
  const imports = self.processImports;
  return imports.all().includes(symbol);
}

export function foldMember(self: Pinned<Folder>, e: ExprId, chain: Chain): Folded {
  const hir = self.hir;
  const key = fileInMemberKey(hir, e);
  if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return foldReadOutOfLiteral(self, e, chain);
  const obj = key[0];
  const name = getValueOfMemberKey(key[1]);
  const isInChain = chain !== Chain.No;
  const form = new LinkForm(isInChain, fileInIsWrittenInBrackets(hir, e) && !self.isHotOfImportMeta(obj));
  const objectState = self.pathStates.get(obj);
  const objectState2 = objectState !== null && fileInIsNameResolvedByTranspiler(hir, e, self.atoms.bytes(name)) ? objectState : null;
  const state2 = objectState2 !== null ? self.inputs.child(objectState2, name, form) : null;
  if (state2 !== null) {
    const folded = tryDecideDefine(self, e, state2);
    if (folded !== null) return folded;
  }
  const folded = foldImportedMember(self, e, obj, name);
  if (folded !== null) return folded;
  const folded2 = foldEnumMemberRead(self, e);
  if (folded2 !== null) return folded2;
  if (name === hot && self.isHotOfImportMeta(e) && !isInChain && !isAssignmentTarget(self, e) && !isDeleteOperand(self, e)) {
    self.markFoldedByBuildAlone(e);
    positionSetInsert(self.conditionsToldByShape, e);
    return decide(self, e, { kind: DecisionKind.Constant, value: { kind: ConstantKind.Undefined } });
  }
  const objectKind = hir.exprs[fileInSkipTypeAssertions(hir, obj)].kind;
  const isMainAccess = objectKind.kind === ExprKindTag.ImportMeta && name === main;
  const isMainRead = isMainAccess && !isInChain && !isAssignmentTarget(self, e) && !isDeleteOperand(self, e);
  const isMain = self.file.importMetaMain;
  if (isMain !== null && isMainRead && !isMainOfImportMetaWritten(self)) {
    self.markFoldedByBuildAlone(e);
    return decide(self, e, { kind: DecisionKind.Constant, value: { kind: ConstantKind.Boolean, value: isMain } });
  }
  return foldReadOutOfLiteral(self, e, chain);
}

export function mayReadMainOfImportMeta(self: Pinned<Folder>, meta: ExprId): boolean {
  const meta2 = findOutermostCast(self, meta);
  const expr = parentExpr(self, meta2);
  const member = expr !== null ? fileInMemberKey(self.hir, expr) : null;
  if (member !== null && member[1].kind === MemberKeyKind.Name) {
    const object = member[0];
    const name = getValueOfMemberKey(member[1]);
    if (object === meta2) return name === main;
  }
  return true;
}

function isMainOfImportMetaWritten(self: Pinned<Folder>): boolean {
  if (self.isMainOfImportMetaWritten === null) {
    const end = self.hir.exprs.length;
    const all = pinned(new Vec<usize>());
    all.reserve(end);
    for (let item = 0; item < end; item++) all.push(item);
    const left = new Pulled<usize>(all.all());
    let found: boolean = false;
    while (!!left.has()) {
      const e = left.take() >>> 0;
      let holds: boolean;
      if (self.hir.exprs[e].kind.kind !== ExprKindTag.ImportMeta) {
        holds = false;
      } else {
        const meta = findOutermostCast(self, e);
        const member = parentExpr(self, meta);
        if (member === null) {
          holds = true;
        } else {
          const key = fileInMemberKey(self.hir, member);
          done: {
            if (key !== null && key[1].kind === MemberKeyKind.Name) {
              const object = key[0];
              const name = getValueOfMemberKey(key[1]);
              if (object === meta && name !== main) {
                holds = false;
                break done;
              }
            }
            if (key !== null && key[0] === meta) holds = isAssignmentTarget(self, member) || isDeleteOperand(self, member);
            else holds = true;
          }
        }
      }
      if (holds) {
        found = true;
        break;
      }
    }
    self.isMainOfImportMetaWritten = found;
  }
  return self.isMainOfImportMetaWritten;
}

export function foldShortCircuit(self: Pinned<Folder>, link: ExprId, object: ExprId, chain: Chain): Folded | null {
  const objectValue = folderFolded(self, object);
  const x = objectValue.value;
  const isShortCircuited =
    chain === Chain.Start && x.kind === ValueKind.Known
      ? self.evaluator.isNullish(x.value)
      : chain === Chain.Continue
        ? positionSetContains(self.shortCircuitedLinks, object)
        : false;
  if (!isShortCircuited) return null;
  positionSetInsert(self.shortCircuitedLinks, link);
  self.markFoldedByBuildAlone(link);
  const undefined_ = valueFrom({ kind: ConstantKind.Undefined });
  return Folded.new(undefined_, objectValue.effects);
}

export function foldImportMeta(self: Pinned<Folder>, e: ExprId): Folded {
  const state = self.inputs.root({ kind: DefineRootKind.ImportMeta });
  return tryDecideDefine(self, e, state) ?? FOLDED_UNKNOWN;
}

export function findMainModuleEquality(self: Pinned<Folder>, comparison: ExprId): boolean | null {
  const isMain = self.file.importMetaMain;
  if (isMain === null) return null;
  return settledMainModuleOperand(self.hir, self.bound, comparison) !== null ? isMain : null;
}

export function findConstInitializer(self: Pinned<Folder>, ident: ExprId): ExprId | null {
  const binding = self.bound.binding(ident);
  if (binding.kind !== BindingTag.Symbol) return null;
  const symbol = binding.value;
  const kind = self.bound.bindingKind(symbol);
  if (kind === BindingKind.Const) return findOnlyInitializer(self, ident, symbol, kind);
  return null;
}

function findOnlyInitializer(self: Pinned<Folder>, ident: ExprId, symbol: SymbolId, kind: BindingKind): ExprId | null {
  const init = findInitializerOfStableBinding(self, symbol);
  if (init === null) return null;
  if (exprIdCmp(init, ident) >= 0 || !hasStaticLookup(self, ident)) return null;
  const isReadBehind = kind !== BindingKind.Var || folderIsReadBehind(self, ident, init);
  const holdsInitializer = isReadBehind && (!isStoredByMocks(self, symbol) || isInlinedByPlainBun(self, ident, symbol, init));
  return holdsInitializer ? init : null;
}

function findInitializerOfStableBinding(self: Pinned<Folder>, symbol: SymbolId): ExprId | null {
  const hasKnown = symbol < self.initializersOfStableBindings.length;
  const found = hasKnown ? self.initializersOfStableBindings.room[symbol] : undefined;
  if (found !== undefined) return found;
  const bound = self.bound;
  const isStableBinding = bound.isStableBinding(symbol);
  let found2: ExprId | null;
  if (isStableBinding) {
    const bindingInitializer = bound.bindingInitializer(self.hir, symbol);
    if (bindingInitializer.kind === BindingInitializerKind.Expression) found2 = bindingInitializer.value;
    else found2 = null;
  } else {
    found2 = null;
  }
  if (hasKnown) self.initializersOfStableBindings.room[symbol] = found2;
  return found2;
}

function isStoredByMocks(self: Pinned<Folder>, symbol: SymbolId): boolean {
  const storedByMocks = self.inputs.storedByMocks;
  if (self.file.isLibrary) return false;
  switch (storedByMocks.kind) {
    case StoredByMocksKind.Nothing:
      return false;
    case StoredByMocksKind.Variables: {
      const variables = storedByMocks.value;
      return !(searchBy(variables, x => symbolIdCmp(x, symbol)) instanceof ThrownUsize);
    }
    case StoredByMocksKind.EveryExport:
      return isExportedVariable(self, symbol);
  }
}

export function isExportedVariable(self: Pinned<Folder>, symbol: SymbolId): boolean {
  const { hir, bound } = self;
  if (self.exportedVariables === null) {
    const exports = bound.table(bound.symbol(bound.fileSymbol).exports);
    const variables = pinned(new Vec<u32>());
    for (const part of exports) {
      for (const decl of bound.symbol(part[1]).decls) {
        let symbolId: SymbolId | null;
        if (decl.kind === DeclKind.Var) {
          symbolId = bound.declaredSymbol(decl);
        } else if (decl.kind === DeclKind.ExportSpec && !hir.exports[hir.exportSpecs[decl.value].export_].hasModuleSpecifier) {
          const spec = decl.value;
          const exportedBinding = bound.exportedBinding(spec);
          if (exportedBinding.kind === BindingTag.Symbol) symbolId = exportedBinding.value;
          else symbolId = null;
        } else {
          symbolId = null;
        }
        if (symbolId === null) continue;
        variables.push(symbolId);
      }
    }
    sortPart(variables.room, 0, variables.length, (x, y) => symbolIdCmp(x, y));
    self.exportedVariables = variables;
  }
  const variables = self.exportedVariables;
  return !(searchBy(variables.all(), x => symbolIdCmp(x, symbol)) instanceof ThrownUsize);
}

function isInlinedByBunRun(self: Pinned<Folder>, ident: ExprId, symbol: SymbolId, init: ExprId): boolean {
  return (
    self.minifiesSyntax() &&
    self.bound.bindingKind(symbol) === BindingKind.Const &&
    self.canBeConstValue(init) &&
    self.isFoldedByBunRun(init) &&
    self.isInConstantPrefix(init) &&
    !self.isInEnumBeside(ident, init)
  );
}

function isInlinedByPlainBun(self: Pinned<Folder>, ident: ExprId, symbol: SymbolId, init: ExprId): boolean {
  if (self.inputs.runsInPlace) return self.holdsUnderMinifySyntax(folder => isInlinedByBunRun(folder, ident, symbol, init));
  return isInlinedByBunRun(self, ident, symbol, init);
}

function folderIsReadBehind(self: Pinned<Folder>, ident: ExprId, init: ExprId): boolean {
  const isKnown = folderFolded(self, init).value.kind === ValueKind.Known;
  if (!isKnown && findRuntimeValueKind(self, init) === null) return false;
  self.runOrder ??= RunOrder.new(self.hir);
  const order = self.runOrder;
  return order.isReadBehind(self.hir, ident, init);
}

export function isConstantReadBehindItsDeclaration(self: Pinned<Folder>, read: ExprId): boolean {
  const kind2 = self.hir.exprs[read].kind;
  const binding = self.bound.binding(read);
  if (!(kind2.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return false;
  const symbol = binding.value;
  const kind = self.bound.bindingKind(symbol);
  const initializer = findOnlyInitializer(self, read, symbol, kind);
  return kind === BindingKind.Const && initializer !== null && folderIsReadBehind(self, read, initializer);
}

function noteConstantRead(self: Pinned<Folder>, ident: ExprId, symbol: SymbolId): void {
  const init = findInitializerOfStableBinding(self, symbol);
  if (init === null) return;
  if (
    exprIdCmp(init, ident) >= 0 ||
    !hasStaticLookup(self, ident) ||
    isAssignmentTarget(self, ident) ||
    (isStoredByMocks(self, symbol) && !isInlinedByPlainBun(self, ident, symbol, init))
  )
    return;
  const initFoldedValue = foldedValue(self, init);
  if (initFoldedValue.kind !== FoldedValueKind.Constant) return;
  const constant = initFoldedValue.value;
  self.runOrder ??= RunOrder.new(self.hir);
  const order = self.runOrder;
  if (order.isInitializedAt(self.hir, self.bound, ident, init)) self.constantReads.push([ident, constant]);
}

function foldConstRead(self: Pinned<Folder>, ident: ExprId, symbol: SymbolId, kind: BindingKind): Folded {
  if (kind === BindingKind.Const || kind === BindingKind.Let || kind === BindingKind.Var) noteConstantRead(self, ident, symbol);
  const init =
    kind === BindingKind.Const || kind === BindingKind.Let || kind === BindingKind.Var
      ? findOnlyInitializer(self, ident, symbol, kind)
      : null;
  if (init === null) return FOLDED_UNKNOWN;
  if (kind === BindingKind.Let && !isAssignmentTarget(self, ident)) {
    const initFoldedValue = foldedValue(self, init);
    if (initFoldedValue.kind === FoldedValueKind.Constant) {
      const constant = initFoldedValue.value;
      self.constantsOfLets.push([ident, constant]);
    }
  }
  const isConst = kind === BindingKind.Const;
  const isInlined = isInlinedByBunRun(self, ident, symbol, init);
  if (!isInlined) {
    self.markFoldedByBuildAlone(ident);
    self.markFoldedUnderMinifySyntaxIf(ident, folder => isInlinedByBunRun(folder, ident, symbol, init));
  }
  const initFoldedValue = foldedValue(self, init);
  if (initFoldedValue.kind === FoldedValueKind.Constant) {
    const constant = initFoldedValue.value;
    if ((isInlined || (isConst && isLibraryBinding(self, symbol))) && !isAssignmentTarget(self, ident)) {
      return decide(self, ident, { kind: DecisionKind.Constant, value: constant });
    }
  }
  copyCondition(self, ident, init);
  const effects =
    isConst && noteConstantOfEnumMember(self, ident, init)
      ? folderFolded(self, init).effects
      : isConst
        ? Effects.DeadZoneCheck
        : Effects.Unknown;
  return Folded.new(folderFolded(self, init).value, effects);
}

function isLibraryBinding(self: Pinned<Folder>, symbol: SymbolId): boolean {
  const at = self.bound.symbolScope(symbol);
  const scope = at < self.bound.scopes.length ? self.bound.scopes[at] : null;
  return self.file.isLibrary && scope !== null && scope.kind.kind === ScopeKindTag.File;
}

function tryDecideDefine(self: Pinned<Folder>, e: ExprId, state: PathState | null): Folded | null {
  if (state === null) return null;
  self.pathStates.insert(e, state);
  const value = self.inputs.withValueOf(state);
  if (value === null) return null;
  const isRenamedIdentifier = self.hir.exprs[e].kind.kind === ExprKindTag.Ident && value.kind === DefineValueKind.GlobalPath;
  if (!isRenamedIdentifier && isAssignmentTarget(self, e)) return null;
  const constantGlobals = KNOWN_undefined;
  const constantGlobals2 = KNOWN_NaN;
  const constantGlobals3 = KNOWN_Infinity;
  const kind = self.hir.exprs[e].kind;
  const isConstantGlobal =
    kind.kind === ExprKindTag.Ident &&
    (kind.value === constantGlobals || kind.value === constantGlobals2 || kind.value === constantGlobals3);
  if (!isConstantGlobal && !self.inputs.isUserDefined(state)) self.markFoldedByBuildAlone(e);
  let folded: Folded;
  switch (value.kind) {
    case DefineValueKind.Constant: {
      const constant = value.value;
      folded = decide(self, e, { kind: DecisionKind.Constant, value: constant });
      break;
    }
    case DefineValueKind.GlobalPath: {
      const path = value.value;
      folded = decide(self, e, { kind: DecisionKind.GlobalPath, value: path });
      break;
    }
    case DefineValueKind.Data: {
      const data = value.value;
      if (data.kind === DataValueKind.Array || data.kind === DataValueKind.Object) conditionsInsert(self.conditions, e, true);
      folded = decide(self, e, decisionOfData(data));
      break;
    }
    case DefineValueKind.RuntimeValue: {
      const folded2 = noteLoaderValue(self, e);
      self.effects.room[e] = effectsOfPath(self, e);
      folded = folded2;
      break;
    }
    case DefineValueKind.RuntimeConstant: {
      if (isDeleteOperand(self, e)) return null;
      const constant = value.value;
      folded = Folded.new(valueFrom(constant), effectsOfPath(self, e));
      break;
    }
  }
  return folded;
}

function effectsOfPath(self: Pinned<Folder>, path: ExprId): Effects {
  "use inline";
  if (self.hir.exprs[path].kind.kind === ExprKindTag.Ident) return Effects.None;
  return Effects.MemberRead;
}

export function findRuntimeValueKind(self: Pinned<Folder>, e: ExprId): RuntimeValueKind | null {
  const state2 = self.pathStates.lookUp(e);
  if (state2 === undefined) return null;
  const withValueOf = self.inputs.withValueOf(state2);
  if (withValueOf === null) return null;
  if (withValueOf.kind === DefineValueKind.RuntimeValue) return withValueOf.value;
  return null;
}

export function hasMemberInEveryRun(self: Pinned<Folder>, object: ExprId, name: SemaAtom): boolean {
  const member = self.pathStates.get(object);
  const member2 = member !== null ? self.inputs.child(member, name, LINK_FORM_DOT) : null;
  const defineValue = member2 !== null ? self.inputs.withValueOf(member2) : null;
  if (defineValue !== null && (defineValue.kind === DefineValueKind.RuntimeValue || defineValue.kind === DefineValueKind.RuntimeConstant))
    return true;
  return false;
}

export function hasStaticLookup(self: Pinned<Folder>, ident: ExprId): boolean {
  const scope = self.bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: ident });
  return scope === null;
}

function findOutermostCast(self: Pinned<Folder>, e: ExprId): ExprId {
  "use inline";
  let outermost: ExprId = e;
  for (;;) {
    const parent = parentExpr(self, outermost);
    if (parent === null) break;
    if (fileInTypeAssertionOperand(self.hir, parent) === null) break;
    outermost = parent;
  }
  return outermost;
}

export function isAssignmentTarget(self: Pinned<Folder>, e: ExprId): boolean {
  const target = findOutermostCast(self, e);
  return self.bound.getAssignmentTarget(self.hir, target) !== null;
}

export function isDeleteOperand(self: Pinned<Folder>, e: ExprId): boolean {
  const parent = parentExpr(self, findOutermostCast(self, e));
  const parentKind = parent !== null ? self.hir.exprs[parent].kind : null;
  if (parentKind !== null && parentKind.kind === ExprKindTag.Unary && parentKind.op === UnOp.Delete) return true;
  return false;
}

function isDefineRoot(self: Pinned<Folder>, ident: ExprId): boolean {
  return !self.inputs.isEmpty() && self.bound.isEvaluatedIdent(ident) && !isInWithScope(self.bound, ident) && !isDeleteOperand(self, ident);
}
