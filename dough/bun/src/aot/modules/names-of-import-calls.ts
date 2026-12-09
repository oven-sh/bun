"use on demand";
"use among threads";
import { caught } from "../../../rust/core.ts";
import { ThrownUsize, positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../rust/vec.ts";
import {
  BindingTag,
  ModuleRefKind,
  fileInSkipTypeAssertions,
  parsedSource,
  sharedSortByKey,
  sharedSortUnstable,
  sharedSortUnstableByKey,
  symbolIdCmp,
} from "../../ahead.ts";
import { ImportBindingKind } from "./bindings.ts";
import { ThrownModuleFailureKind } from "./failures.ts";
import { type NamedMember, NamedMemberKind, type PendingBinding, PendingBindingKind, fileBinderResolveName } from "./imports.ts";
import { type FileBinder, type StandsFor, StandsForKind, enclosingMember, findOutermostTypeAssertion } from "./namespace-members.ts";
import type { ModuleRef } from "./plan.ts";
import { ScannedSiteKind } from "./requests.ts";
import { BuiltinId } from "../../codegen/aot-builtin-ids.ts";
import { MemberLookupKind, findName, member } from "../../codegen/aot-builtin-table.ts";
import { ModuleKind } from "../../codegen/aot-schema.ts";
import { u32Cmp } from "../../common/answers.ts";
import { subarray } from "dough";
import { type Interner, KNOWN_then, type SemaAtom, esModule } from "../../sema/atom.ts";
import { type Parent, ParentKind, type SymbolId, getValueOfParent } from "../../sema/bind/index.ts";
import {
  Chain,
  type ExprId,
  ExprKindTag,
  FLAGS_REST,
  FnKind,
  type PatId,
  PatKindTag,
  type PropKey,
  PropKeyKind,
  VarKind,
  exprIdFrom,
  exprIdIsNone,
  fileInIdAt,
  fileInReplacedEvaluation,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
} from "../../sema/hir.ts";
import { fileInRuntimeBindingKey } from "../../sema/hir/runtime-syntax.ts";
import { ImportSiteKindTag } from "../../sema/import-sites.ts";
import type { FileId, Files } from "../../sema/program.ts";

/** An executable can't replace the methods of promises. */
export function findMethodOfPromise(atoms: Pinned<Interner>, name: SemaAtom): BuiltinId | null {
  const builtinName = findName(atoms.bytes(name));
  if (builtinName === null) return null;
  const memberLookup = member(BuiltinId.PromisePrototype, builtinName);
  if (memberLookup.kind === MemberLookupKind.Found) {
    return memberLookup.value;
  }
  return null;
}

export function callsPromiseAll(files: Files, file: FileId, callee: ExprId): boolean {
  const callee2 = fileInSkipTypeAssertions(files.hir(file), callee);
  const source = parsedSource(files, file);
  const called: BuiltinId | null = source !== null ? source.builtins.builtinOfExpression(callee2) : null;
  if (called !== BuiltinId.PromiseAll) return false;
  for (const compiled of files.codeGraph.compiledFiles) {
    const other = parsedSource(files, compiled);
    if (other !== null && other.builtins.replacesPromise) return false;
  }
  return true;
}

/** `const names = await import("./a")`: a name that the file reads off the object is a variable of the module. */
export function fileBinderBindNamesOfImportCalls(self: Pinned<FileBinder>): void {
  const { hir, bound, analysis, scan } = self;
  if (self.context.runsTests || self.context.input.runsInPlace) return;
  const holders = pinned(new Vec<[u32, ModuleRef]>());
  const all = analysis.importSites;
  const scannedSites = scan.sites.all();
  const count = Math.min(all.length, scannedSites.length);
  for (let i = 0; i < count; i++) {
    const site = all[i];
    const answer = scannedSites[i];
    const kind = site.kind;
    if (!(kind.kind === ImportSiteKindTag.ImportCall && answer.kind === ScannedSiteKind.Module)) continue;
    const call = kind.value;
    const module = answer.value;
    if (!analysis.decisions.isDeadExpr(call) && fileInReplacedEvaluation(hir, call) === null && !fileBinderHasOptions(self, call)) {
      const pattern: PatId | null = fileBinderFindPatternOfImportCall(self, call);
      if (pattern !== null && fileBinderHoldsVariables(self, module)) fileBinderBindPatternOfImportCall(self, pattern, module, holders);
    }
  }
  if (holders.length !== 0) {
    sharedSortByKey(
      holders.all(),
      (given: [SymbolId, ModuleRef]) => {
        const symbol = given[0];
        return symbol;
      },
      u32Cmp,
    );
    const end = hir.exprs.length;
    for (let reference = 0; reference < end; reference++) {
      if (!bound.isEvaluatedIdent(reference) || analysis.decisions.isDeadExpr(reference) || bound.isInTypeQuery(reference)) continue;
      const binding = bound.binding(reference);
      if (binding.kind !== BindingTag.Symbol) continue;
      const symbol = binding.value;
      const at = searchBy(holders.all(), x => symbolIdCmp(x[0], symbol));
      if (!(at instanceof ThrownUsize) && bound.staticBinding(reference) !== null)
        fileBinderBindNameReadOffHolder(self, reference, holders.room[at][1]);
    }
  }
  const patterns = self.imports.patternsOfImportCalls;
  sharedSortUnstableByKey<[PatId, ModuleRef], PatId>(
    patterns.all(),
    (given: [PatId, ModuleRef]): PatId => {
      const pattern = given[0];
      return pattern;
    },
    u32Cmp,
  );
  sharedSortUnstable<ExprId>(self.imports.membersOfImportCalls.all(), u32Cmp);
}

/** The options may ask for another type when the program runs, and then the file is another module. */
function fileBinderHasOptions(self: Pinned<FileBinder>, call: ExprId): boolean {
  "use inline";
  const kind = self.hir.exprs[call].kind;
  if (kind.kind === ExprKindTag.ImportCall) {
    if (kind.args.len > 1) return true;
  }
  return false;
}

function fileBinderIsThenOfPromise(self: Pinned<FileBinder>, name: SemaAtom): boolean {
  "use inline";
  const method: BuiltinId | null = findMethodOfPromise(self.context.files.atoms, name);
  return method === BuiltinId.PromisePrototypeThen;
}

function fileBinderHoldsVariables(self: Pinned<FileBinder>, module: ModuleRef): boolean {
  const { modules, evicted } = self.context;
  if (module.kind !== ModuleRefKind.File) return false;
  const file = module.value;
  return (
    modules.interop(module).kind === ModuleKind.SourceText &&
    !modules.withMayBeReevaluated(file) &&
    !evicted.contains(module) &&
    !evicted.isTableReached &&
    !self.context.mocked.contains(module)
  );
}

function fileBinderFindVariableNamed(self: Pinned<FileBinder>, module: ModuleRef, name: SemaAtom): PendingBinding | null {
  if (name === esModule) return null;
  const member = self.resolveMember({ kind: StandsForKind.ImportedNamespace, value: module }, name);
  if (member === null) return null;
  if (
    member.kind === NamedMemberKind.Binding &&
    member.value.kind === PendingBindingKind.Bound &&
    member.value.value.kind === ImportBindingKind.Variable
  ) {
    const variable = member.value.value.value;
    const binding: PendingBinding = member.value;
    if (fileBinderHoldsVariables(self, { kind: ModuleRefKind.File, value: variable.file })) return binding;
  }
  return null;
}

function fileBinderFindUser(self: Pinned<FileBinder>, value: ExprId): [ExprId, Parent] {
  const outermostTypeAssertion = findOutermostTypeAssertion(self.hir, self.bound, value);
  return [outermostTypeAssertion, self.bound.parentOfExpr(outermostTypeAssertion)];
}

function fileBinderFindPatternOfImportCall(self: Pinned<FileBinder>, call: ExprId): PatId | null {
  const hir = self.hir;
  const exprId: [ExprId, Parent] = fileBinderFindUser(self, call);
  if (exprId[1].kind !== ParentKind.Expr) return null;
  const promise = exprId[0];
  const user = getValueOfParent(exprId[1]);
  const kind = hir.exprs[user].kind;
  if (kind.kind === ExprKindTag.Array) {
    const items = kind.value;
    const range: [usize, usize] = items.range();
    const all = hir.ids;
    const from = range[0];
    const to = range[1];
    const place = positionFrom(from, to, i => exprIdFrom(all[i]) === promise);
    if (place === null) return null;
    const itemsRange: [usize, usize] = items.range();
    const ids = hir.ids;
    const itemsRangeFrom = itemsRange[0];
    const itemsRangeTo = itemsRange[1];
    const count = Math.min(itemsRangeTo - itemsRangeFrom, place);
    const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
    vec.reserve(count);
    for (let i = 0; i < count; i++) {
      vec.push(exprIdFrom(ids[itemsRangeFrom + i]));
    }
    let left = vec.all();
    let found: u32 | null = null;
    for (;;) {
      const left2 = left;
      if (!(left2.length > 0)) break;
      left = subarray(left2, 1);
      const it = left2[0];
      if (hir.exprs[it].kind.kind !== ExprKindTag.Spread) continue;
      found = it;
      break;
    }
    if (found !== null) return null;
    const callOfPromiseAll: ExprId | null = fileBinderFindCallOfPromiseAll(self, user);
    if (callOfPromiseAll === null) return null;
    const pattern: PatId | null = fileBinderFindPatternOfSettled(self, callOfPromiseAll);
    if (pattern === null) return null;
    const kind2 = hir.pats[pattern].kind;
    if (kind2.kind !== PatKindTag.Array) return null;
    const elements = kind2.value;
    const fromStart = elements.start;
    const end = (elements.start + elements.len) >>> 0;
    const from2 = fromStart + place;
    if (!(from2 < end)) return null;
    const element = hir.patElems[patElemIdFrom(from2)];
    const isPlain2 = !element.isRest && exprIdIsNone(element.default_);
    return isPlain2 ? element.pat : null;
  }
  return fileBinderFindPatternOfSettled(self, call);
}

function fileBinderFindCallOfPromiseAll(self: Pinned<FileBinder>, list: ExprId): ExprId | null {
  const hir = self.hir;
  const user: [ExprId, Parent] = fileBinderFindUser(self, list);
  if (user[1].kind !== ParentKind.Expr) return null;
  const userList = user[0];
  const all = getValueOfParent(user[1]);
  const kind = hir.exprs[all].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const call = kind.value;
  const call2 = hir.calls[call];
  const isAll =
    callsPromiseAll(self.context.files, self.file, call2.callee) && call2.args.len === 1 && fileInIdAt(hir, call2.args, 0) === userList;
  return isAll ? all : null;
}

/** What `await` or the callback of `then` binds to the value of the promise. */
function fileBinderFindPatternOfSettled(self: Pinned<FileBinder>, promise: ExprId): PatId | null {
  const hir = self.hir;
  const exprId: [ExprId, Parent] = fileBinderFindUser(self, promise);
  if (exprId[1].kind !== ParentKind.Expr) return null;
  const exprIdPromise = exprId[0];
  const user = getValueOfParent(exprId[1]);
  const kind = hir.exprs[user].kind;
  if (kind.kind === ExprKindTag.Await) {
    const exprId: [ExprId, Parent] = fileBinderFindUser(self, user);
    if (exprId[1].kind === ParentKind.VarInit) {
      const declaration = getValueOfParent(exprId[1]);
      const declaration2 = hir.varDecls[declaration];
      const kind = declaration2.kind;
      const isPlain2 = kind === VarKind.Var || kind === VarKind.Let || kind === VarKind.Const;
      return isPlain2 ? declaration2.pat : null;
    }
    return null;
  }
  if (kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) {
    const { obj, name } = kind;
    if (obj === exprIdPromise && fileBinderIsThenOfPromise(self, name)) {
      const parentOfExpr = self.bound.parentOfExpr(user);
      if (parentOfExpr.kind !== ParentKind.Expr) return null;
      const written = parentOfExpr.value;
      const kind = hir.exprs[written].kind;
      if (kind.kind !== ExprKindTag.Call) return null;
      const call = kind.value;
      const call2 = hir.calls[call];
      if (call2.callee !== user || call2.chain !== Chain.No || call2.args.isEmpty()) return null;
      const callback = fileInSkipTypeAssertions(hir, fileInIdAt(hir, call2.args, 0));
      const kind2 = hir.exprs[callback].kind;
      if (kind2.kind !== ExprKindTag.Fn) return null;
      const callback2 = kind2.value;
      const self2 = hir.fns[callback2].params;
      const fromStart = self2.start;
      const end = (self2.start + self2.len) >>> 0;
      if (!(fromStart < end)) return null;
      const parameter = hir.params[paramIdFrom(fromStart)];
      const isPlain2 = hir.fns[callback2].kind === FnKind.Arrow && exprIdIsNone(parameter.default_) && (parameter.flags & FLAGS_REST) === 0;
      return isPlain2 ? parameter.pat : null;
    }
  }
  return null;
}

function fileBinderBindPatternOfImportCall(
  self: Pinned<FileBinder>,
  pattern: PatId,
  module: ModuleRef,
  holders: Pinned<Vec<[SymbolId, ModuleRef]>>,
): void {
  // An object with a method `then` is no more than the promise of another value.
  const result = caught(() => fileBinderResolveName(self, module, KNOWN_then), ThrownModuleFailureKind);
  if (!(result instanceof ThrownModuleFailureKind) || self.context.tables.hasDynamicNames(module)) return;
  switch (self.hir.pats[pattern].kind.kind) {
    case PatKindTag.Ident: {
      const holder = self.findHolder(pattern);
      if (holder !== null) holders.push([holder, module]);
      return;
    }
    case PatKindTag.Object:
      fileBinderBindNamesOfPattern(self, pattern, module);
      return;
    case PatKindTag.Missing:
    case PatKindTag.Array:
      return;
  }
}

function fileBinderBindNamesOfPattern(self: Pinned<FileBinder>, pattern: PatId, module: ModuleRef): void {
  const hir = self.hir;
  const kind = hir.pats[pattern].kind;
  if (kind.kind !== PatKindTag.Object) return;
  const properties = kind.value;
  const found = pinned(new Vec<[[ModuleRef, u32], NamedMember<PendingBinding>]>());
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  for (let i = from; i < end; i++) {
    const property = patPropIdFrom(i);
    const bindingKey: PropKey = fileInRuntimeBindingKey(hir, property);
    if (!(bindingKey.kind === PropKeyKind.Name && !hir.patProps[property].isRest)) return;
    const name = bindingKey.value;
    const variableNamed: PendingBinding | null = fileBinderFindVariableNamed(self, module, name);
    const variable: [SemaAtom, PendingBinding] | null = variableNamed !== null ? [name, variableNamed] : null;
    if (variable === null) return;
    const variableName = variable[0];
    const variable2 = variable[1];
    found.push([[module, variableName], { kind: NamedMemberKind.Binding, value: variable2 }]);
  }
  self.imports.namedMembers.add(found.all());
  self.imports.patternsOfImportCalls.push([pattern, module]);
}

function fileBinderBindNameReadOffHolder(self: Pinned<FileBinder>, reference: ExprId, module: ModuleRef): void {
  const member = enclosingMember(self.hir, self.bound, reference);
  if (member !== null) {
    const name = member[1];
    const namespace: StandsFor = { kind: StandsForKind.ImportedNamespace, value: module } as StandsFor;
    if (fileBinderFindVariableNamed(self, module, name) !== null) {
      const bindEnclosingMember = self.bindEnclosingMember(reference, namespace);
      if (bindEnclosingMember !== null) {
        const member = bindEnclosingMember[0];
        self.imports.membersOfImportCalls.push(member);
        return;
      }
    }
    return;
  }
  const user: [ExprId, Parent] = fileBinderFindUser(self, reference);
  if (user[1].kind === ParentKind.VarInit && !self.mayBeUndefined(reference)) {
    const declaration = getValueOfParent(user[1]);
    fileBinderBindNamesOfPattern(self, self.hir.varDecls[declaration].pat, module);
  }
}
