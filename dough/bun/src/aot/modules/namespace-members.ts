"use on demand";
"use among threads";
import { caught, unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, filled, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { catchUp, rawEquals, subarray } from "dough";
import { type KnownFunction, KnownReferenceKind } from "../known-helpers/find.ts";
import { Helper, Shape, shapeHelper } from "../known-helpers/published.ts";
import { type ParsedSource, parsedSource } from "../load/sources.ts";
import { AccessedModule, AnswerMember, CopiedExports, Holder, ImportBindingKind, type RequiredName } from "./bindings.ts";
import { ThrownModuleFailureKind } from "./failures.ts";
import {
  type BindContext,
  type FileImports,
  type NamedMember,
  NamedMemberKind,
  type PendingBinding,
  PendingBindingKind,
  fileBinderExportsOrdinaryObject,
  fileBinderHasNameOnceRun,
  fileBinderIsAbsentFromMocks,
  fileBinderIsExported,
  fileBinderIsHiddenFromNamespace,
  fileBinderIsMemberOfRuntimeModule,
  fileBinderResolveName,
  fileBinderResolveRequiredName,
  findNamesSpiedOn,
  getValueOfPendingBinding,
} from "./imports.ts";
import { type PlannedSite, SiteKeyKind } from "./order.ts";
import { type Member, MemberKind, type ModuleRef, ModuleRefKind, type OfModuleRef, type PlanView, ViewKind } from "./plan.ts";
import type { FileScan } from "./requests.ts";
import { InnerModuleKind } from "./wrapped.ts";
import { isEsModule } from "../../codegen/aot-builtin-table.ts";
import { ImportPhase, ModuleKind } from "../../codegen/aot-schema.ts";
import { u32Cmp } from "../../common/answers.ts";
import { type OfModuleRefAndU32, type OfModuleRefAndU32AndU32, OfSymbolIdAndAtomAtom } from "../../common/manuals.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { KNOWN_default, type SemaAtom, esModule } from "../../sema/atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  OfSymbolId,
  ParentKind,
  type SymbolId,
  symbolIdCmp,
  symbolIdIsSome,
  symbolIdSome,
} from "../../sema/bind/index.ts";
import { type Binding, BindingTag, InitialState, equalsBinding } from "../../sema/bind/runtime.ts";
import type { FileAnalysis } from "../../sema/file-analysis.ts";
import { ConstantKind, DecisionKind, FoldedValueKind } from "../../sema/fold.ts";
import {
  BinOp,
  Chain,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FnBodyKind,
  FnKind,
  type PatId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  type VarDeclId,
  VarKind,
  equalsPropKey,
  exprIdCmp,
  exprIdFrom,
  exprIdIsSome,
  exprIdSome,
  fileInBranches,
  fileInIdAt,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import {
  MemberKeyKind,
  equalsMemberKey,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../sema/hir/expr-flags.ts";
import { fileInRuntimePropertyKey, isProtoSetter } from "../../sema/hir/runtime-syntax.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import { type FileId, Sym } from "../../sema/program.ts";
import { sharedSortByKey, sharedSortUnstable, sharedSortUnstableByKey } from "../../sema/util.ts";
import { fileBinderBindNamesOfImportCalls } from "../../ahead.ts";

class Root implements Value {
  constructor(
    public symbol: SymbolId,
    readonly standsFor: StandsFor,
    readonly holder: u32 | null,
  ) {}

  copy(): Root {
    return new Root(this.symbol, this.standsFor, this.holder);
  }
}

export const enum StandsForKind {
  ImportedNamespace,
  RequiredNamespace,
  Exports,
  Copy,
}
export type StandsFor =
  | { readonly kind: StandsForKind.ImportedNamespace; readonly value: ModuleRef }
  | { readonly kind: StandsForKind.RequiredNamespace; readonly value: ModuleRef }
  | { readonly kind: StandsForKind.Exports; readonly value: ModuleRef }
  | {
      readonly kind: StandsForKind.Copy;
      readonly module: ModuleRef;
      readonly hasMarker: boolean;
      readonly isStar: boolean;
      readonly hasDefaultAlone: boolean;
    };

export function standsForModule(self: StandsFor): ModuleRef {
  "use inline";
  const module =
    self.kind === StandsForKind.ImportedNamespace
      ? self.value
      : self.kind === StandsForKind.RequiredNamespace
        ? self.value
        : self.kind === StandsForKind.Exports
          ? self.value
          : self.kind === StandsForKind.Copy
            ? self.module
            : unreachable();
  return module;
}

export class FileBinder implements Value {
  constructor(
    readonly context: Pinned<BindContext>,
    readonly file: FileId,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly scan: Pinned<FileScan>,
    readonly imports: Inline<Pinned<FileImports>>,
    readonly requiredNameSet: Inline<Pinned<HashSet<[ModuleRef, SemaAtom], typeof OfModuleRefAndU32>>>,
    readonly statementsListed: Inline<Pinned<HashSet<[ModuleRef, SemaAtom, SemaAtom], typeof OfModuleRefAndU32AndU32>>>,
    readonly namespaceValueSet: Inline<Pinned<HashSet<ModuleRef, typeof OfModuleRef>>>,
    readonly exportsValueSet: Inline<Pinned<HashSet<ModuleRef, typeof OfModuleRef>>>,
  ) {}

  bindNamespaceMembers(this: Pinned<FileBinder>): void {
    const roots = pinned(this.collectImportedRoots());
    const holders = pinned(new Vec<Pinned<Holder>>());
    for (const site of this.context.sites.of(this.file)) this.bindSite(site, roots, holders);
    if (roots.length !== 0) {
      sharedSortByKey(roots.all(), root => root.symbol, u32Cmp);
      this.bindReferences(roots.all(), holders.all());
    }
    fileBinderBindNamesOfImportCalls(this);
    this.bindMembersOfExportHelpers();
    this.settleCopies(holders.all());
    sharedSortUnstableByKey(holders.all(), holder => holder.symbol, u32Cmp);
    const imports = this.imports;
    imports.holders.become(holders);
    sharedSortUnstableByKey(
      imports.unreadSites.all(),
      given => {
        const call = given[0];
        return call;
      },
      u32Cmp,
    );
    sharedSortUnstableByKey(
      imports.destructuredHolders.all(),
      given => {
        const holder = given[0];
        return holder;
      },
      u32Cmp,
    );
    sharedSortUnstableByKey(
      imports.accessed.all(),
      given => {
        const member = given[0];
        return member;
      },
      u32Cmp,
    );
    sharedSortUnstableByKey(
      imports.fixedMembers.all(),
      given => {
        const member = given[0];
        return member;
      },
      u32Cmp,
    );
  }

  bindMembersOfExportHelpers(this: Pinned<FileBinder>): void {
    const { hir, bound, context } = this;
    const list = hir.enums;
    if (
      (list !== null ? list.all() : []).length !== 0 ||
      !context.knownHelpers.hasFunctions(this.file) ||
      context.modules.withMayBeReevaluated(this.file)
    )
      return;
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    const statements = pinned(new Vec<u32>());
    statements.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) statements.push(stmtIdFrom(all[i]));
    const getters = pinned(
      HashMap.default2<[SymbolId, SemaAtom], [u32, SymbolId | null], typeof OfSymbolIdAndAtomAtom>(OfSymbolIdAndAtomAtom),
    );
    const statementsAll = statements.all();
    const all2 = statements.all();
    const count = Math.min(statementsAll.length, all2.length - 1);
    for (let i = 0; i < count; i++) {
      const first = statementsAll[i];
      const second = all2[1 + i];
      this.findGettersOfExportHelper(first, second, getters);
    }
    if (getters.rows.keys.length === 0) return;
    makeOnce(context.namesSpiedOnAt, 0, () => findNamesSpiedOn(context));
    catchUp();
    const [isAnyNameSpiedOn, namesSpiedOn] = context.namesSpiedOnAt[0]!;
    if (isAnyNameSpiedOn) return;
    const pendingBindings = this.imports.bindings.all();
    const set = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
    for (const pendingBinding of pendingBindings) set.insert(pendingBinding[0]);
    const end = hir.exprs.length;
    for (let reference = 0; reference < end; reference++) {
      if (
        !bound.isEvaluatedIdent(reference) ||
        this.analysis.decisions.isDeadExpr(reference) ||
        bound.isInTypeQuery(reference) ||
        bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: reference }) !== null
      )
        continue;
      const binding = bound.binding(reference);
      if (binding.kind !== BindingTag.Symbol) continue;
      const target = binding.value;
      const exprId = enclosingMember(hir, bound, reference);
      if (exprId === null) continue;
      const [member, name] = exprId;
      const symbolId = getters.get([target, name]);
      if (!(symbolId !== null && symbolId[1] !== null)) continue;
      const symbolIdEnd = symbolId[0];
      const returned = symbolId[1];
      const isRead =
        symbolIdEnd <= hir.exprs[reference].pos &&
        isOutsideOptionalChain(hir, member) &&
        !isAssignmentTarget(hir, bound, member) &&
        !isDeleted(hir, bound, member);
      if (isRead) {
        if (!namesSpiedOn.has(name)) {
          if (!set.has(returned)) {
            const binding: Member = { kind: MemberKind.Binding, value: new Sym(this.file, returned) };
            const fixed: ModuleRef = { kind: ModuleRefKind.File, value: this.file };
            this.imports.fixedMembers.push([member, [fixed, binding]]);
          }
        }
      }
    }
  }

  findGettersOfExportHelper(
    this: Pinned<FileBinder>,
    declared: StmtId,
    called: StmtId,
    getters: Pinned<HashMap<[SymbolId, SemaAtom], [u32, SymbolId | null], typeof OfSymbolIdAndAtomAtom>>,
  ): true | null {
    const { hir, bound, context } = this;
    const decisions = this.analysis.decisions;
    const kind = hir.stmts[declared].kind;
    const kind2 = hir.stmts[called].kind;
    if (!(kind.kind === StmtKindTag.Var && kind2.kind === StmtKindTag.Expr)) return null;
    const declarations = kind.value;
    const call = kind2.value;
    if (decisions.isDeadStmt(declared) || decisions.isDeadStmt(called)) return null;
    const fromStart = declarations.start;
    const end = (declarations.start + declarations.len) >>> 0;
    if (!(fromStart < end && declarations.len === 1)) return null;
    const declaration = hir.varDecls[varDeclIdFrom(fromStart)];
    const isPlain2 =
      hir.pats[declaration.pat].kind.kind === PatKindTag.Ident &&
      (declaration.kind === VarKind.Var || declaration.kind === VarKind.Let || declaration.kind === VarKind.Const);
    const exprId = exprIdSome(declaration.init);
    if (exprId === null) return null;
    const kind3 = hir.exprs[fileInSkipTypeAssertions(hir, exprId)].kind;
    const isEmptyLiteral = kind3.kind === ExprKindTag.Object && kind3.value.isEmpty();
    const target = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Var, value: declaration.pat }));
    if (target === null) return null;
    if (!isPlain2 || !isEmptyLiteral || !bound.isStableBinding(target) || bound.isVisibleToEval(target)) return null;
    const end2 = hir.exprs[call].end;
    const kind4 = hir.exprs[fileInSkipTypeAssertions(hir, call)].kind;
    if (kind4.kind !== ExprKindTag.Call) return null;
    const call2 = kind4.value;
    const call3 = hir.calls[call2];
    if (call3.chain !== Chain.No || call3.args.len !== 2) return null;
    const known = context.knownHelpers.certainCallee(context.files, this.file, call3.callee);
    if (known === null) return null;
    const object = fileInSkipTypeAssertions(hir, fileInIdAt(hir, call3.args, 0));
    const fillsTarget =
      hir.exprs[object].kind.kind === ExprKindTag.Ident && equalsBinding(bound.binding(object), { kind: BindingTag.Symbol, value: target });
    if (known.shape !== Shape.ExportDefinesGetters || !fillsTarget) return null;
    const literal = fileInSkipTypeAssertions(hir, fileInIdAt(hir, call3.args, 1));
    const kind5 = hir.exprs[literal].kind;
    if (kind5.kind !== ExprKindTag.Object) return null;
    const properties = kind5.value;
    const found = pinned(new Vec<[u32, u32 | null]>());
    const propertiesFrom = properties.start;
    const end3 = (properties.start + properties.len) >>> 0;
    for (let i = propertiesFrom; i < end3; i++) {
      const id = propIdFrom(i);
      const property = hir.props[id];
      const kind = property.kind;
      const isValue = kind === PropKind.Init || kind === PropKind.Method;
      const propertyKey = fileInRuntimePropertyKey(hir, id);
      if (propertyKey.kind !== PropKeyKind.Name) return null;
      const name = propertyKey.value;
      const value = hir.exprs[fileInSkipTypeAssertions(hir, property.value)].kind;
      if (!isValue || value.kind !== ExprKindTag.Fn || isProtoSetter(property)) return null;
      found.push([name, this.findBindingReturnedByArrow(property.value)]);
    }
    const all = found.all();
    for (const [name, returned] of all) {
      if (getters.insert([target, name], [end2, returned]) !== null) getters.insert([target, name], [end2, null]);
    }
    return true;
  }

  findBindingReturnedByArrow(this: Pinned<FileBinder>, getter: ExprId): SymbolId | null {
    const { hir, bound } = this;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, getter)].kind;
    if (kind.kind !== ExprKindTag.Fn) return null;
    const function_ = kind.value;
    const record = hir.fns[function_];
    const body = record.body;
    if (body.kind !== FnBodyKind.Expr) return null;
    const returned = body.value;
    const runsAtOnce = record.kind === FnKind.Arrow && record.params.isEmpty() && (record.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
    const returned2 = fileInSkipTypeAssertions(hir, returned);
    const kind2 = hir.exprs[returned2].kind;
    const isName =
      kind2.kind === ExprKindTag.Ident &&
      this.analysis.decisions.decision(returned2).kind === DecisionKind.Unknown &&
      bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: returned2 }) === null;
    const binding = bound.binding(returned2);
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      if (runsAtOnce && isName && bound.hasRuntimeValue(symbol)) return symbol;
    }
    return null;
  }

  settleCopies(this: Pinned<FileBinder>, holders: Lasting<Pinned<Holder>[]>): void {
    const calledThrough = pinned(this.imports.copiesCalledThrough.taken());
    sharedSortUnstable<SymbolId>(calledThrough.all(), u32Cmp);
    const members = this.imports.answerMembers;
    sharedSortUnstableByKey(
      members.all(),
      given => {
        const member = given[0];
        return member;
      },
      u32Cmp,
    );
    const all = members.all();
    const readWhole = pinned(new Vec<u32>());
    for (const item of all) {
      if (item[1].name !== null) continue;
      readWhole.push(item[1].holder);
    }
    sharedSortUnstable<SymbolId>(readWhole.all(), u32Cmp);
    const answerMembers = members.all();
    const names = pinned(new Vec<[u32, u32]>());
    for (const answerMember of answerMembers) {
      const f = ([, member]: [ExprId, AnswerMember]): [SymbolId, SemaAtom] | null => {
        const name = member.name;
        if (name === null) return null;
        return [member.holder, name];
      };
      const symbolId = f(answerMember);
      if (symbolId === null) continue;
      names.push(symbolId);
    }
    sharedSortByKey(
      names.all(),
      given => {
        const holder = given[0];
        return holder;
      },
      u32Cmp,
    );
    const seen = pinned(HashSet.default2<[SymbolId, SemaAtom], typeof OfSymbolIdAndAtomAtom>(OfSymbolIdAndAtomAtom));
    names.retain(given => seen.insert(given));
    this.imports.namesReadOnAnswers.become(names);
    for (const holder of holders) {
      const copy_ = holder.copy_;
      if (copy_ === null) continue;
      !(searchBy(calledThrough.all(), x => symbolIdCmp(x, holder.symbol)) instanceof ThrownUsize);
      if (copy_.passesMarkedAnswerOn || !(searchBy(readWhole.all(), x => symbolIdCmp(x, holder.symbol)) instanceof ThrownUsize)) {
        holder.isNeededAsValue = true;
        const module = holder.view.value;
        this.lookAt({ kind: StandsForKind.Exports, value: module });
      }
    }
  }

  collectImportedRoots(this: Pinned<FileBinder>): Vec<Pinned<Root>> {
    const all = this.imports.bindings.all();
    const roots = pinned(new Vec<Pinned<Root>>());
    for (const item of all) {
      const f = ([symbol, binding]: [SymbolId, PendingBinding]): Pinned<Root> | null => {
        const standsFor = importedModule(binding);
        if (standsFor === null) return null;
        return new Root(symbol, standsFor, null);
      };
      const root = f(item);
      if (root === null) continue;
      roots.push(root);
    }
    sharedSortByKey(roots.all(), root => root.symbol, u32Cmp);
    roots.dedup((x, y) => x.symbol === y.symbol);
    return roots.moved();
  }

  bindReferences(this: Pinned<FileBinder>, roots: Lasting<Pinned<Root>[]>, holders: Lasting<Pinned<Holder>[]>): void {
    const { hir, bound, analysis } = this;
    for (const root of roots) if (bound.isVisibleToEval(root.symbol)) this.lookAt(root.standsFor);
    const list = hir.importEquals;
    const end = (list !== null ? list.all() : []).length;
    const all = bound.runtime.implicitReferences();
    for (let binding = 0; binding < end; binding++) {
      const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: binding });
      const isEvaluated = searchBy(analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
      const binding2 = isEvaluated ? bound.entityRootBinding(binding) : null;
      if (binding2 === null) continue;
      const position = findRoot(roots, binding2);
      if (position !== null) this.lookAtRoot(roots[position].copy(), holders);
    }
    for (const binding of all) {
      const node = binding.node;
      if (node.kind === NodeDataKind.Expr && analysis.decisions.isDeadExpr(node.value)) continue;
      const position = findRoot(roots, binding.binding);
      if (position !== null) this.lookAtRoot(roots[position].copy(), holders);
    }
    const source = parsedSource(this.context.files, this.file);
    const parsedSources: Lasting<ParsedSource[]> = source !== null ? [source] : [];
    const objectsOfSpies = pinned(new Vec<u32>());
    for (const part of parsedSources) {
      for (const spyCall of part.builtins.spyCalls) objectsOfSpies.push(spyCall.object);
    }
    sharedSortUnstable<ExprId>(objectsOfSpies.all(), u32Cmp);
    const isUsedAsValue = pinned(vecOf(filled(roots.length, false)));
    const isHandedOut = pinned(vecOf(filled(roots.length, false)));
    const end2 = hir.exprs.length;
    for (let reference = 0; reference < end2; reference++) {
      if (!bound.isEvaluatedIdent(reference)) continue;
      const position = findRoot(roots, bound.binding(reference));
      if (position === null) continue;
      if (analysis.decisions.isDeadExpr(reference) || bound.isInTypeQuery(reference)) continue;
      if (this.context.isHolderInErasedGetter(this.file, reference)) continue;
      const root = pinned(roots[position].copy());
      const isResolvedAtRunTime = bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: reference }) !== null;
      const isValue =
        isResolvedAtRunTime || (!this.bindDestructuredHolder(reference, root) && this.bindMemberPath(reference, root.standsFor));
      if (!isValue) continue;
      const old = isUsedAsValue.room[position];
      isUsedAsValue.room[position] = true;
      if (!old) this.lookAtRoot(root, holders);
      const isTakenBySpy = !isResolvedAtRunTime && !(searchBy(objectsOfSpies.all(), x => exprIdCmp(x, reference)) instanceof ThrownUsize);
      if (!isTakenBySpy) {
        const old = isHandedOut.room[position];
        isHandedOut.room[position] = true;
        if (!old) {
          const standsFor = root.standsFor;
          if (standsFor.kind === StandsForKind.ImportedNamespace || standsFor.kind === StandsForKind.RequiredNamespace) {
            const module = standsFor.value;
            this.imports.namespacesHandedOut.push(module);
          }
        }
      }
    }
  }

  /** `const { name } = holder` */
  bindDestructuredHolder(this: Pinned<FileBinder>, reference: ExprId, root: Pinned<Root>): boolean {
    const { hir, bound } = this;
    const standsFor = root.standsFor;
    const isAnswer = standsFor.kind === StandsForKind.Exports || standsFor.kind === StandsForKind.RequiredNamespace;
    if (root.holder === null || !isAnswer) return false;
    const initializer = findOutermostTypeAssertion(hir, bound, reference);
    const parentOfExpr = bound.parentOfExpr(initializer);
    if (parentOfExpr.kind !== ParentKind.VarInit) return false;
    const declaration = parentOfExpr.value;
    if (!this.bindPattern(hir.varDecls[declaration].pat, root.standsFor)) return false;
    const destructured: [ExprId, [SymbolId, ModuleRef]] = [reference, [root.symbol, standsForModule(root.standsFor)]];
    this.imports.destructuredHolders.push(destructured);
    return true;
  }

  lookAtRoot(this: Pinned<FileBinder>, root: Pinned<Root>, holders: Lasting<Pinned<Holder>[]>): void {
    "use inline";
    const holder = root.holder;
    if (holder !== null) {
      const holdersHolder = holders[holder];
      holdersHolder.isNeededAsValue = true;
      if (holdersHolder.copy_ !== null) {
      }
    }
    this.lookAt(root.standsFor);
  }

  lookAt(this: Pinned<FileBinder>, standsFor: StandsFor): void {
    const module = standsForModule(standsFor);
    const isNamespace = standsFor.kind === StandsForKind.ImportedNamespace || standsFor.kind === StandsForKind.RequiredNamespace;
    if (isNamespace && this.namespaceValueSet.insert(module)) this.imports.namespaceValues.push(module);
    if (this.isCommonjs(module) && this.exportsValueSet.insert(module)) this.imports.exportsValues.push(module);
  }

  lookAtRequiredJsxModule(this: Pinned<FileBinder>, exporter: ModuleRef): void {
    if (this.isCommonjs({ kind: ModuleRefKind.File, value: this.file }) && this.isCommonjs(exporter)) {
      this.lookAt({ kind: StandsForKind.Exports, value: exporter });
    }
  }

  isCommonjs(this: Pinned<FileBinder>, module: ModuleRef): boolean {
    return this.context.modules.interop(module).kind === ModuleKind.CommonJs;
  }

  isEsmWrapper(this: Pinned<FileBinder>, module: ModuleRef): boolean {
    if (module.kind !== ModuleRefKind.Inner) return false;
    const { file, callback } = module;
    const inner = this.context.modules.wrapped.ofCallback(file, callback);
    return inner !== null && inner.kind === InnerModuleKind.Esm;
  }

  isDeadSite(this: Pinned<FileBinder>, site: Pinned<PlannedSite>): boolean {
    const decisions = this.analysis.decisions;
    const key = site.key;
    if (key.kind === SiteKeyKind.Call || key.kind === SiteKeyKind.Request) {
      const call = key.value;
      return decisions.isDeadExpr(call);
    }
    const declaration = key.value;
    const list = this.hir.importEquals;
    return decisions.isDeadStmt((list !== null ? list.all() : [])[declaration].stmt);
  }

  bindSite(
    this: Pinned<FileBinder>,
    site: Pinned<PlannedSite>,
    roots: Pinned<Vec<Pinned<Root>>>,
    holders: Pinned<Vec<Pinned<Holder>>>,
  ): void {
    if (this.isDeadSite(site)) return;
    const context = this.context;
    const target = site.target;
    if (this.isEsmWrapper(target)) return;
    let answer: StandsFor;
    let view: PlanView;
    if (context.modules.interop(target).kind === ModuleKind.SourceText) {
      answer = { kind: StandsForKind.RequiredNamespace, value: target };
      view = { kind: ViewKind.Namespace, value: target };
    } else {
      answer = { kind: StandsForKind.Exports, value: target };
      view = { kind: ViewKind.Exports, value: target };
    }
    const x = target.kind === ModuleRefKind.File && context.modules.withMayBeReevaluated(target.value);
    const hasInstances = x && context.modules.interop(target).kind === ModuleKind.SourceText;
    const mayAnswerAnotherObject =
      hasInstances ||
      context.evicted.isStoredInCache(target) ||
      (context.order.isCodeOfProgram(target) &&
        (context.evicted.contains(target) ||
          context.mocked.contains(target) ||
          (context.modules.interop(target).kind !== ModuleKind.CommonJs && context.evicted.isTableReached)));
    if (mayAnswerAnotherObject) {
      this.lookAt(answer);
      return;
    }
    if (this.bindCopy(site, view, roots, holders)) return;
    if (!site.evaluates || !site.isProven) {
      this.lookAt(answer);
      return;
    }
    const key = site.key;
    let call: ExprId;
    switch (key.kind) {
      case SiteKeyKind.Call:
        call = key.value;
        break;
      case SiteKeyKind.Request:
        this.lookAt(answer);
        return;
      case SiteKeyKind.ImportEquals: {
        const declaration = key.value;
        const symbol = this.bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: declaration });
        const isHolder = symbolIdIsSome(symbol) && !fileBinderIsExported(this, symbol) && !this.bound.isVisibleToEval(symbol);
        if (isHolder) {
          addHolder(roots, holders, symbol, EXPR_ID_NONE, view, answer, null);
          return;
        }
        this.lookAt(answer);
        return;
      }
    }
    if (this.context.isRequiredByStar(this.file, call)) {
      this.imports.unreadSites.push([call, false]);
      return;
    }
    const symbol = this.findHolderOfMarkedModule(call, answer);
    if (symbol !== null) {
      this.imports.unreadSites.push([call, false]);
      addHolder(roots, holders, symbol, call, view, answer, null);
      return;
    }
    const { hir, bound } = this;
    const parentOfExpr = bound.parentOfExpr(findOutermostTypeAssertion(hir, bound, call));
    if (parentOfExpr.kind === ParentKind.VarInit) {
      const declaration = parentOfExpr.value;
      const symbol2 = this.findHolderDeclaredBy(declaration);
      if (symbol2 !== null) {
        this.imports.unreadSites.push([call, false]);
        addHolder(roots, holders, symbol2, call, view, answer, null);
        return;
      }
      if (this.bindPattern(hir.varDecls[declaration].pat, answer)) {
        this.imports.unreadSites.push([call, false]);
        return;
      }
    } else if (parentOfExpr.kind === ParentKind.Stmt) {
      const statement = parentOfExpr.value;
      if (hir.stmts[statement].kind.kind === StmtKindTag.Expr && !this.context.tables.commonjs.isReplacedLate(site.target)) {
        // The file may define a getter as `module.exports`, and `require()` runs it.
        this.imports.unreadSites.push([call, true]);
        return;
      }
    }
    if (this.bindMemberPath(call, answer)) {
      this.lookAt(answer);
      return;
    }
    this.imports.unreadSites.push([call, false]);
  }

  isMarked(this: Pinned<FileBinder>, answer: StandsFor): boolean {
    const module = standsForModule(answer);
    if (this.context.marker(module) !== true) return false;
    let holds: boolean;
    switch (answer.kind) {
      case StandsForKind.RequiredNamespace:
        holds = caught(() => fileBinderResolveName(this, module, esModule), ThrownModuleFailureKind) instanceof ThrownModuleFailureKind;
        break;
      case StandsForKind.Exports:
        holds = true;
        break;
      case StandsForKind.ImportedNamespace:
      case StandsForKind.Copy:
        holds = false;
        break;
    }
    return holds;
  }

  findHolderOfMarkedModule(this: Pinned<FileBinder>, required: ExprId, answer: StandsFor): SymbolId | null {
    const { hir, bound, context } = this;
    const operand = findOutermostTypeAssertion(hir, bound, required);
    const written = parentExpression(bound, operand);
    if (written === null) return null;
    const kind = hir.exprs[written].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call = kind.value;
    const call2 = hir.calls[call];
    if (call2.chain !== Chain.No || call2.args.len !== 1 || fileInIdAt(hir, call2.args, 0) !== operand || !this.isMarked(answer))
      return null;
    const helpers = context.knownHelpers;
    const known = helpers.calleeReturningMarkedValue(context.files, this.file, call2.callee);
    if (known === null) return null;
    const helper2 = shapeHelper(known.shape);
    if (!(helper2 === Helper.ImportStar || helper2 === Helper.ImportDefault)) return null;
    const parentOfExpr = bound.parentOfExpr(findOutermostTypeAssertion(hir, bound, written));
    if (parentOfExpr.kind !== ParentKind.VarInit) return null;
    const declaration = parentOfExpr.value;
    return this.findHolderDeclaredBy(declaration);
  }

  bindCopy(
    this: Pinned<FileBinder>,
    site: Pinned<PlannedSite>,
    view: PlanView,
    roots: Pinned<Vec<Pinned<Root>>>,
    holders: Pinned<Vec<Pinned<Holder>>>,
  ): boolean {
    const { hir, bound } = this;
    const key = site.key;
    if (key.kind !== SiteKeyKind.Call) return false;
    const call = key.value;
    if (!site.isProven) return false;
    const copy_ = this.findCopy(site, call);
    if (copy_ === null) return false;
    const parentOfExpr = bound.parentOfExpr(findOutermostTypeAssertion(hir, bound, copy_.written));
    if (parentOfExpr.kind !== ParentKind.VarInit) return false;
    const declaration = parentOfExpr.value;
    const symbol = this.findHolderDeclaredBy(declaration);
    if (symbol === null) return false;
    if (site.evaluates) this.imports.unreadSites.push([call, false]);
    const standsFor: StandsFor = {
      kind: StandsForKind.Copy,
      module: site.target,
      hasMarker: copy_.hasMarker,
      isStar: copy_.passesMarkedAnswerOn,
      hasDefaultAlone: copy_.wrapsUnmarkedAnswer,
    };
    addHolder(roots, holders, symbol, call, view, standsFor, copy_.copy());
    return true;
  }

  findCopy(this: Pinned<FileBinder>, site: Pinned<PlannedSite>, required: ExprId): Pinned<CopiedExports> | null {
    const { hir, bound, context } = this;
    const target = site.target;
    const required2 = findOutermostTypeAssertion(hir, bound, required);
    const copy_ = pinned(
      new CopiedExports(
        /* written */ EXPR_ID_NONE,
        /* passesMarkedAnswerOn */ false,
        /* wrapsUnmarkedAnswer */ false,
        /* hasMarker */ false,
      ),
    );
    const wrapping = (written: ExprId): Pinned<CopiedExports> | null => {
      const isMarked = context.marker(target) === true;
      const exportsFunction = context.tables.commonjs.exportsFunction(target);
      return exportsFunction && !isMarked
        ? new CopiedExports(written, copy_.passesMarkedAnswerOn, /* wrapsUnmarkedAnswer */ true, copy_.hasMarker)
        : null;
    };
    const written = this.findInlineWrapper(required2);
    if (written !== null) return wrapping(written);
    const written2 = parentExpression(bound, required2);
    if (written2 === null) return null;
    const kind = hir.exprs[written2].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call = kind.value;
    const call2 = hir.calls[call];
    if (
      call2.chain !== Chain.No ||
      !(call2.args.len === 1 || (call2.args.len as usize) === 2) ||
      fileInIdAt(hir, call2.args, 0) !== required2
    )
      return null;
    const givesObject = target.kind === ModuleRefKind.Runtime ? !isEsModule(target.value) : this.isCommonjs(target);
    if (!givesObject) return null;
    const helpers = context.knownHelpers;
    const known = helpers.certainCallee(context.files, this.file, call2.callee);
    if (known === null) return null;
    const moduleRef = target as ModuleRef;
    const isOrdinaryObject =
      moduleRef.kind === ModuleRefKind.Runtime
        ? !context.mocked.contains(target) && !context.evicted.isTableReached
        : fileBinderExportsOrdinaryObject(this, target);
    const isMarked = this.isCommonjs(target) && context.marker(target) === true;
    const copy = pinned(new CopiedExports(written2, copy_.passesMarkedAnswerOn, copy_.wrapsUnmarkedAnswer, copy_.hasMarker));
    const shape = known.shape;
    let asksForMarkerAlone: boolean;
    switch (shape) {
      case Shape.ToEsModuleShowsUnmarkedValueAsDefault:
        asksForMarkerAlone = true;
        break;
      case Shape.ToEsModuleShowsValueWithoutDefaultAsDefault:
        asksForMarkerAlone = false;
        break;
      case Shape.ImportStarAnswersMarkedValueOrBindsItsEnumerableNames:
      case Shape.ImportStarAnswersMarkedValueOrBindsItsOwnNames: {
        const shape = known.shape as Shape;
        const isCopy = (call2.args.len as usize) === 1 && !isMarked && this.bindsGetters(known);
        return isCopy ? new CopiedExports(copy.written, /* passesMarkedAnswerOn */ true, copy.wrapsUnmarkedAnswer, copy.hasMarker) : null;
      }
      case Shape.ImportDefaultAnswersMarkedValueOrWrapsIt:
        if ((call2.args.len as usize) === 1) return wrapping(written2);
        return null;
      default:
        return null;
    }
    const range = call2.args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    const from2 = rangeFrom + 1;
    let passesOverMarker: boolean;
    if (from2 >= to) {
      passesOverMarker = false;
    } else {
      const flag = exprIdFrom(ids[from2]);
      const constant = this.analysis.decisions.constant(hir, fileInSkipTypeAssertions(hir, flag));
      matched: {
        switch (constant.kind) {
          case FoldedValueKind.Constant: {
            const constant2 = constant.value;
            switch (constant2.kind) {
              case ConstantKind.Undefined:
              case ConstantKind.Null:
                passesOverMarker = false;
                break matched;
              case ConstantKind.Boolean:
                if (!(constant2.value as boolean)) {
                  passesOverMarker = false;
                  break matched;
                }
                if (constant2.value as boolean) {
                  passesOverMarker = true;
                  break matched;
                }
                break;
              case ConstantKind.Number: {
                const number = constant2.value as number;
                passesOverMarker = number !== 0 && rawEquals(number, number);
                break matched;
              }
            }
            break;
          }
        }
        return null;
      }
    }
    const hasMarker = !passesOverMarker && isMarked && (asksForMarkerAlone || fileBinderHasNameOnceRun(this, target, KNOWN_default));
    isOrdinaryObject && (asksForMarkerAlone || passesOverMarker || context.marker(target) === false);
    return new CopiedExports(copy.written, copy.passesMarkedAnswerOn, copy.wrapsUnmarkedAnswer, hasMarker);
  }

  /** `(a = require("./a")) && a.__esModule ? a : { default: a }`, as minifiers write the helper in line. */
  findInlineWrapper(this: Pinned<FileBinder>, required: ExprId): ExprId | null {
    const { hir, bound } = this;
    const assigned = parentExpression(bound, required);
    if (assigned === null) return null;
    const kind = hir.exprs[assigned].kind;
    if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return null;
    const { target, value } = kind;
    const name = bound.binding(target);
    const namesAnswer = (expression: ExprId): boolean => {
      return hir.exprs[expression].kind.kind === ExprKindTag.Ident && equalsBinding(bound.binding(expression), name);
    };
    if (value !== required || hir.exprs[target].kind.kind !== ExprKindTag.Ident || name.kind !== BindingTag.Symbol) return null;
    const test = parentExpression(bound, assigned);
    if (test === null) return null;
    const written = parentExpression(bound, test);
    if (written === null) return null;
    const kind2 = hir.exprs[test].kind;
    const kind3 = hir.exprs[written].kind;
    if (!(kind2.kind === ExprKindTag.Binary && kind2.op === BinOp.And && kind3.kind === ExprKindTag.Cond)) return null;
    const { left, right } = kind2;
    const tested = kind3.test;
    const branches2 = fileInBranches(hir, kind3.branches);
    const exprId = fileInMemberKey(hir, right);
    if (exprId === null) return null;
    const [marked, key] = exprId;
    const kind4 = hir.exprs[right].kind;
    const isPlain2 = kind4.kind === ExprKindTag.Dot && kind4.chain === Chain.No;
    const kind5 = hir.exprs[branches2.no].kind;
    if (kind5.kind !== ExprKindTag.Object) return null;
    const properties = kind5.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    const all: Pinned<Vec<PropId>> = new Vec<u32>();
    all.reserve(Math.max(end - from, 0));
    for (let i = from; i < end; i++) all.push(propIdFrom(i));
    let allProperties = all.all();
    const left2 = allProperties;
    if (left2.length > 0) allProperties = subarray(left2, 1);
    const wrapped2 = left2.length > 0 ? left2[0] : null;
    const left3 = allProperties;
    if (left3.length > 0) allProperties = subarray(left3, 1);
    if (!(wrapped2 !== null && left3.length === 0)) return null;
    const wrapped = hir.props[wrapped2];
    const isWrapper =
      left === assigned &&
      tested === test &&
      isPlain2 &&
      equalsMemberKey(key, { kind: MemberKeyKind.Name, value: esModule }) &&
      namesAnswer(marked) &&
      namesAnswer(branches2.yes) &&
      equalsPropKey(wrapped.key, { kind: PropKeyKind.Name, value: KNOWN_default }) &&
      wrapped.kind === PropKind.Init &&
      namesAnswer(wrapped.value);
    return isWrapper ? written : null;
  }

  bindsGetters(this: Pinned<FileBinder>, helper: Pinned<KnownFunction>): boolean {
    const helpers = this.context.knownHelpers;
    const all = helper.references;
    let found: boolean = true;
    for (const item of all) {
      let holds: boolean;
      switch (item.kind) {
        case KnownReferenceKind.Helper: {
          const symbol = item.symbol;
          const values = helpers.binding(this.file, symbol);
          let holds2: boolean;
          if (values !== null) {
            holds2 = values.functions.all().every(x => {
              const known = helpers.function(this.file, x.definition);
              return known !== null && known.shape !== Shape.CreateBindingCopiesValue;
            });
          } else {
            holds2 = false;
          }
          holds = holds2;
          break;
        }
        case KnownReferenceKind.Global:
          holds = true;
          break;
        case KnownReferenceKind.Loaded:
        case KnownReferenceKind.Holder:
          holds = false;
          break;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  bindMemberOfAnswer(
    this: Pinned<FileBinder>,
    holder: ExprId,
    member: ExprId,
    name: SemaAtom,
    module: ModuleRef,
    isStar: boolean,
  ): boolean | null {
    const { hir, bound } = this;
    const binding = bound.binding(fileInSkipTypeAssertions(hir, holder));
    if (binding.kind !== BindingTag.Symbol) return null;
    const bindingHolder = binding.value;
    const isCalled = isCallee(hir, bound, member);
    if (name === KNOWN_default) {
      if (isStar || isCalled) return null;
      const whole = new AnswerMember(bindingHolder, null);
      this.imports.answerMembers.push([member, whole]);
      return true;
    }
    const hasName =
      module.kind === ModuleRefKind.Runtime
        ? fileBinderIsMemberOfRuntimeModule(this, module.value, name)
        : fileBinderHasNameOnceRun(this, module, name);
    if (!hasName) return null;
    const named = new AnswerMember(bindingHolder, name);
    this.imports.answerMembers.push([member, named]);
    if (isCalled) this.imports.copiesCalledThrough.push(bindingHolder);
    return isStar || module.kind === ModuleRefKind.Runtime;
  }

  findHolderDeclaredBy(this: Pinned<FileBinder>, declaration: VarDeclId): SymbolId | null {
    "use inline";
    const kind = this.hir.varDecls[declaration].kind;
    if (kind === VarKind.Using || kind === VarKind.AwaitUsing) return null;
    return this.findHolder(this.hir.varDecls[declaration].pat);
  }

  findHolder(this: Pinned<FileBinder>, pattern: PatId): SymbolId | null {
    const bound = this.bound;
    if (this.hir.pats[pattern].kind.kind !== PatKindTag.Ident) return null;
    const holder = bound.staticInitializedSymbol(pattern);
    if (holder === null) return null;
    return bound.isStableBinding(holder) && !fileBinderIsExported(this, holder) && !bound.isVisibleToEval(holder) ? holder : null;
  }

  bindPattern(this: Pinned<FileBinder>, pattern: PatId, answer: StandsFor): boolean {
    const hir = this.hir;
    const kind = hir.pats[pattern].kind;
    if (kind.kind !== PatKindTag.Object) return false;
    const properties = kind.value;
    const members = pinned(new Vec<[[ModuleRef, u32], NamedMember<PendingBinding>]>());
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const property = hir.patProps[patPropIdFrom(i)];
      const key = property.key;
      if (key.kind !== PropKeyKind.Name) return false;
      const name = key.value;
      if (property.isRest) return false;
      const found = this.resolveMember(answer, name);
      if (found !== null && found.kind === NamedMemberKind.Binding) {
        const binding = found.value;
        if (!hasVariable(binding)) return false;
      }
      if (found !== null) members.push([[standsForModule(answer), name], found]);
      else return false;
    }
    this.imports.namedMembers.add(members.all());
    return true;
  }

  resolveMember(this: Pinned<FileBinder>, standsFor: StandsFor, name: SemaAtom): NamedMember<PendingBinding> | null {
    const module = standsForModule(standsFor);
    const context = this.context;
    const isCopy = standsFor.kind === StandsForKind.Copy;
    const isExports = isCopy || standsFor.kind === StandsForKind.Exports;
    if (isExports && !context.input.isPlainName(name)) return null;
    if (isCopy && name !== esModule && !fileBinderHasNameOnceRun(this, module, name)) return null;
    if (name === esModule) {
      if (standsFor.kind === StandsForKind.RequiredNamespace) {
        const resolved = caught(() => fileBinderResolveName(this, module, name), ThrownModuleFailureKind);
        if (!(resolved instanceof ThrownModuleFailureKind) && resolved[1] === null) {
          const binding = resolved[0];
          return { kind: NamedMemberKind.Binding, value: binding };
        }
      }
      if (
        standsFor.kind === StandsForKind.RequiredNamespace ||
        standsFor.kind === StandsForKind.Exports ||
        standsFor.kind === StandsForKind.Copy
      ) {
        const marker = context.marker(module);
        if (marker === null) return null;
        return { kind: NamedMemberKind.Fixed, value: { kind: MemberKind.Marker, value: marker } };
      }
      return null;
    }
    let resolved: [PendingBinding, Pinned<RequiredName> | null] | ThrownModuleFailureKind;
    switch (standsFor.kind) {
      case StandsForKind.ImportedNamespace: {
        if (fileBinderIsHiddenFromNamespace(this, module, name)) return null;
        const resolved2 = caught(() => fileBinderResolveName(this, module, name), ThrownModuleFailureKind);
        done: {
          if (
            !(resolved2 instanceof ThrownModuleFailureKind) &&
            resolved2[0].kind === PendingBindingKind.Bound &&
            getValueOfPendingBinding(resolved2[0]).kind === ImportBindingKind.Variable &&
            resolved2[1] !== null
          ) {
            const binding: PendingBinding = resolved2[0];
            if (fileBinderIsAbsentFromMocks(this, module, name)) {
              resolved = [binding, null];
              break done;
            }
          }
          resolved = resolved2;
        }
        break;
      }
      case StandsForKind.RequiredNamespace:
      case StandsForKind.Exports:
      case StandsForKind.Copy: {
        const resolved2 = caught(() => fileBinderResolveRequiredName(this, module, name), ThrownModuleFailureKind);
        resolved = resolved2;
        break;
      }
    }
    if (!(resolved instanceof ThrownModuleFailureKind) && resolved[1] === null) {
      const binding = resolved[0];
      return !isExports || hasVariable(binding) ? { kind: NamedMemberKind.Binding, value: binding } : null;
    }
    if (resolved instanceof ThrownModuleFailureKind && standsFor.kind === StandsForKind.RequiredNamespace)
      return { kind: NamedMemberKind.Fixed, value: { kind: MemberKind.Undefined } };
    return null;
  }

  mayBeUndefined(this: Pinned<FileBinder>, reference: ExprId): boolean {
    const reference2 = fileInSkipTypeAssertions(this.hir, reference);
    if (this.hir.exprs[reference2].kind.kind !== ExprKindTag.Ident) return false;
    const binding = this.bound.binding(reference2);
    return binding.kind === BindingTag.Symbol && this.bound.initialState(binding.value) === InitialState.Undefined;
  }

  bindEnclosingMember(this: Pinned<FileBinder>, reference: ExprId, standsFor: StandsFor): [ExprId, StandsFor | null] | null {
    const { hir, bound } = this;
    const exprId = enclosingMember(hir, bound, reference);
    if (exprId === null) return null;
    const [member, name] = exprId;
    const module = standsForModule(standsFor);
    const isExports = standsFor.kind === StandsForKind.Exports || standsFor.kind === StandsForKind.Copy;
    if (
      isAssignmentTarget(hir, bound, member) ||
      isDeleted(hir, bound, member) ||
      (!isOutsideOptionalChain(hir, member) && (isExports || this.mayBeUndefined(reference)))
    )
      return null;
    switch (standsFor.kind) {
      case StandsForKind.Copy:
        if (standsFor.hasDefaultAlone && name !== KNOWN_default) return null;
        if (!standsFor.hasMarker) {
          const bindMemberOfAnswer = this.bindMemberOfAnswer(reference, member, name, module, standsFor.isStar);
          if (bindMemberOfAnswer === null) return null;
          if (bindMemberOfAnswer) return [member, null];
          break;
        }
        if (isCallee(hir, bound, member)) {
          const binding = bound.binding(fileInSkipTypeAssertions(hir, reference));
          if (binding.kind === BindingTag.Symbol) {
            const holder = binding.value;
            this.imports.copiesCalledThrough.push(holder);
          }
        }
        break;
      case StandsForKind.ImportedNamespace:
      case StandsForKind.RequiredNamespace:
      case StandsForKind.Exports:
        break;
    }
    const member2 = this.resolveMember(standsFor, name);
    if (member2 === null) return null;
    if (member2.kind === NamedMemberKind.Fixed) {
      const fixed = member2.value;
      this.imports.fixedMembers.push([member, [module, fixed]]);
      return [member, null];
    }
    const binding = member2.value;
    this.imports.members.push([member, binding]);
    const isImported = standsFor.kind === StandsForKind.ImportedNamespace;
    const accessed = new AccessedModule(module, name, isImported);
    this.imports.accessed.push([member, accessed]);
    if (isCallee(hir, bound, member)) {
      if (binding.kind === PendingBindingKind.Synthetic && isExports) {
        const { module: owner, name } = binding;
        this.imports.calledMembers.push([module, owner, name]);
      } else if (isImported && this.isCommonjs(module)) this.imports.calledNamespaceMembers.push([module, name]);
    }
    const inner = eagerNamespaceModule(binding);
    const inner2: StandsFor | null =
      inner !== null
        ? standsFor.kind === StandsForKind.RequiredNamespace
          ? { kind: StandsForKind.RequiredNamespace, value: inner }
          : { kind: StandsForKind.ImportedNamespace, value: inner }
        : null;
    if (inner2 !== null && this.context.mocked.contains(module)) {
      this.lookAt(inner2);
      return [member, null];
    }
    return [member, inner2];
  }

  bindMemberPath(this: Pinned<FileBinder>, reference: ExprId, standsFor: StandsFor): boolean {
    let isMemberBound: boolean = false;
    for (;;) {
      const bindEnclosingMember = this.bindEnclosingMember(reference, standsFor);
      if (bindEnclosingMember === null) break;
      const [member, inner] = bindEnclosingMember;
      isMemberBound = true;
      if (inner === null) return false;
      reference = member;
      standsFor = inner;
    }
    if (isMemberBound) {
      this.lookAt(standsFor);
      return false;
    }
    return !this.isOnlyTested(reference);
  }

  isNullOrUndefined(this: Pinned<FileBinder>, expression: ExprId): boolean {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    const constant = this.analysis.decisions.constant(this.hir, expression2);
    if (
      constant.kind === FoldedValueKind.Constant &&
      (constant.value.kind === ConstantKind.Undefined || constant.value.kind === ConstantKind.Null)
    )
      return true;
    return false;
  }

  isOnlyTested(this: Pinned<FileBinder>, expression: ExprId): boolean {
    const { hir, bound } = this;
    const tested = findOutermostTypeAssertion(hir, bound, expression);
    const parentOfExpr = bound.parentOfExpr(tested);
    if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
      const user = parentOfExpr.value;
      const kind = hir.exprs[user].kind;
      switch (kind.kind) {
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Not) return true;
          break;
        case ExprKindTag.Cond:
          return kind.test === tested;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.And) return kind.left === tested;
          if (kind.op === BinOp.EqEq || kind.op === BinOp.NotEq || kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEqEq) {
            const left = kind.left;
            const right = kind.right;
            return this.isNullOrUndefined(left === tested ? right : left);
          }
          break;
      }
      return false;
    }
    if (parentOfExpr.kind === ParentKind.Stmt) {
      const statement = parentOfExpr.value;
      const kind = hir.stmts[statement].kind;
      if (
        kind.kind === StmtKindTag.If ||
        kind.kind === StmtKindTag.While ||
        kind.kind === StmtKindTag.DoWhile ||
        kind.kind === StmtKindTag.For
      ) {
        return kind.test === tested;
      }
      return false;
    }
    return false;
  }
}

function findRoot(roots: Lasting<Pinned<Root>[]>, binding: Binding): usize | null {
  if (binding.kind !== BindingTag.Symbol) return null;
  const symbol = binding.value;
  const found = searchBy(roots, x => symbolIdCmp(x.symbol, symbol));
  if (found instanceof ThrownUsize) return null;
  return found;
}

function hasVariable(binding: PendingBinding): boolean {
  "use inline";
  if (
    binding.kind === PendingBindingKind.Synthetic ||
    (binding.kind === PendingBindingKind.Bound && binding.value.kind === ImportBindingKind.Variable)
  )
    return true;
  return false;
}

function addHolder(
  roots: Pinned<Vec<Pinned<Root>>>,
  holders: Pinned<Vec<Pinned<Holder>>>,
  symbol: SymbolId,
  call: ExprId,
  view: PlanView,
  standsFor: StandsFor,
  copy_: Pinned<CopiedExports> | null,
): void {
  "use inline";
  roots.push(new Root(symbol, standsFor, holders.length));
  holders.push(new Holder(symbol, call, view, /* isNeededAsValue */ false, copy_ === null ? null : copy_.copy()));
}

export function importedModule(binding: PendingBinding): StandsFor | null {
  if (binding.kind === PendingBindingKind.Bound && binding.value.kind === ImportBindingKind.Exports) {
    return { kind: StandsForKind.Exports, value: binding.value.module };
  }
  const namespaceModule = eagerNamespaceModule(binding);
  return namespaceModule !== null ? { kind: StandsForKind.ImportedNamespace, value: namespaceModule } : null;
}

function eagerNamespaceModule(binding: PendingBinding): ModuleRef | null {
  "use inline";
  if (binding.kind === PendingBindingKind.Bound && binding.value.kind === ImportBindingKind.Namespace) {
    const module = binding.value.module;
    if (binding.value.phase === ImportPhase.Evaluation) return module;
    return null;
  }
  return null;
}

function parentExpression(bound: Pinned<BoundInInArena>, expression: ExprId): ExprId | null {
  const parentOfExpr = bound.parentOfExpr(expression);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const parent = parentOfExpr.value;
    return exprIdSome(parent);
  }
  return null;
}

export function findOutermostTypeAssertion(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, operand: ExprId): ExprId {
  "use inline";
  let outermost: ExprId = operand;
  for (;;) {
    const parent = parentExpression(bound, outermost);
    if (parent === null) break;
    if (fileInTypeAssertionOperand(hir, parent) !== outermost) break;
    outermost = parent;
  }
  return outermost;
}

export function enclosingMember(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: ExprId): [ExprId, SemaAtom] | null {
  const object2 = findOutermostTypeAssertion(hir, bound, object);
  const member = parentExpression(bound, object2);
  if (member === null) return null;
  const key = fileInMemberKey(hir, member);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const memberObject = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (memberObject === object2) return [member, name];
  }
  return null;
}

function isAssignmentTarget(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, member: ExprId): boolean {
  const target = findOutermostTypeAssertion(hir, bound, member);
  return bound.getAssignmentTarget(hir, target) !== null;
}

function isOutsideOptionalChain(hir: Pinned<FileInInArena>, member: ExprId): boolean {
  "use inline";
  const kind = hir.exprs[member].kind;
  if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return false;
  return kind.chain === Chain.No;
}

function isDeleted(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, member: ExprId): boolean {
  const outermost = findOutermostTypeAssertion(hir, bound, member);
  const user = parentExpression(bound, outermost);
  if (user === null) return false;
  const kind = hir.exprs[user].kind;
  return kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete;
}

function isCallee(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, member: ExprId): boolean {
  const outermost = findOutermostTypeAssertion(hir, bound, member);
  const user = parentExpression(bound, outermost);
  if (user === null) return false;
  const kind = hir.exprs[user].kind;
  if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.TaggedTemplate) {
    const call = kind.value;
    return hir.calls[call].callee === outermost;
  }
  return false;
}
