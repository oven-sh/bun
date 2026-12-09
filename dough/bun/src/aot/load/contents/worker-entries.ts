"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes } from "../../../../rust/buf.ts";
import {
  type Bytes,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiGraphic,
  isAsciiLetter,
  isSame,
  isText,
  lower,
  startsWithText,
  upper,
} from "../../../../rust/bytes.ts";
import { isSomeAnd, unreachable } from "../../../../rust/core.ts";
import { isAsciiControl } from "../../../../rust/formatting.ts";
import { toDigit, usizeOfInt } from "../../../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, lastPositionFrom } from "../../../../rust/lists.ts";
import { Ptr } from "../../../../rust/pointers.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { beginOnce, endOnce } from "../../../../rust/threads.ts";
import { Vec, only, pinned, searchBy, vecOf } from "../../../../rust/vec.ts";
import { addressOfElement, ch, int, letters, subarray } from "dough";
import { type ResolvedBuiltins, ResolvedKind } from "../../builtins/resolve.ts";
import { BUILTIN_FLAGS_IS_GLOBAL_OBJECT, Origin } from "../../builtins/table/entries.ts";
import { IntrinsicKind } from "../../builtins/table/syntax.ts";
import { isNameOfText } from "../../module-keys.ts";
import type { PathOptions } from "../../options.ts";
import { type FileContents, NodeWorkerOutOfSight } from "../contents.ts";
import { isRelativePath } from "./entry-points.ts";
import { isMadeOfTexts, isPartOfLongerText, isWrittenAsValue } from "./load-names.ts";
import type { ScanInput } from "./scan.ts";
import {
  contentsScanAddCodeGivenToWorker,
  contentsScanFindSourcePath,
  contentsScanFindText,
  contentsScanIsToldToEvaluate,
} from "./worker-entries/texts.ts";
import { isInNodeModules } from "../index.ts";
import { readPathAboveRoot } from "../module-paths.ts";
import { isModuleOfPlugin } from "../plugin-modules.ts";
import { Loader, loaderFromString } from "../../../ast/loader.ts";
import { hexByteLower } from "../../../bun-core/fmt.ts";
import { replaceCharInPlace } from "../../../bun-core/index.ts";
import { contains, containsChar, indexOfAny, indexOfCharUsize, split } from "../../../bun-core/string/immutable.ts";
import { BuiltinId, type BuiltinName, type RuntimeModule, runtimeModuleFromRegistryId } from "../../../codegen/aot-builtin-ids.ts";
import {
  canonicalId,
  findName,
  global as aotBuiltinTableGlobal,
  hasFlag,
  lookupEntry,
  moduleBySpecifier,
  ownMember,
  specifierOf,
  textOfName,
} from "../../../codegen/aot-builtin-table.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import { repeat } from "../../../model/alloc/slice.ts";
import type { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { toNative } from "../../../paths/index.ts";
import {
  KNOWN_default,
  KNOWN_type,
  type OfU32,
  type SemaAtom,
  fileURLToPath,
  filename,
  meta_dir,
  meta_dirname,
  meta_filename,
  path,
  pathToFileURL,
  url,
} from "../../../sema/atom.ts";
import { DeclKind, ParentKind, type SymbolId, getValueOfDecl, symbolIdCmp } from "../../../sema/bind/index.ts";
import { type Binding, BindingInitializerKind, BindingTag, CommonJsVariable, equalsBinding } from "../../../sema/bind/runtime.ts";
import { toNative as driverHostToNative } from "../../../sema/driver/host.ts";
import { ConstantKind, FoldedValueKind, getValueOfConstant, getValueOfFoldedValue } from "../../../sema/fold.ts";
import { endsInNameWithExtension } from "../../../sema/fold/string-affixes.ts";
import {
  BinOp,
  type CallId,
  type ClassId,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  type ImportId,
  OfClassId,
  type PatId,
  PatKindTag,
  type PatPropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  exportSpecIdFrom,
  exprIdFrom,
  exprIdIsSome,
  fileInBranches,
  fileInImportAttribute,
  patPropIdFrom,
  propIdFrom,
} from "../../../sema/hir.ts";
import {
  type MemberKey,
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../../sema/hir/expr-flags.ts";
import { fileInRuntimeBindingKey } from "../../../sema/hir/runtime-syntax.ts";
import {
  type ImportSiteKind,
  ImportSiteKindTag,
  type ImportSpecifier,
  ImportSpecifierKind,
  ResolvedForm,
  equalsImportSpecifier,
  importSiteKindCall,
} from "../../../sema/import-sites.ts";
import { findHeritageConstructed, findHeritageOfSuperCall } from "../../../sema/import-sites/call-sites.ts";
import { ENCODERS } from "../../../sema/import-sites/encoders.ts";
import { type ExportedNames, isExported } from "../../../sema/import-sites/parameters.ts";
import { type FileInInArena, type NodeData, NodeDataKind } from "../../../sema/node.ts";
import type { HostModuleId } from "../../../sema/program/code-graph.ts";
import {
  CodeResolutionKind,
  type ComputedCandidate,
  ComputedCandidateKind,
  ComputedResolutionKind,
  ExternalKind,
  type SiteResolution,
  SiteResolutionKind,
} from "../../../sema/resolve/code.ts";
import type { FinishedFile } from "../../../sema/resolve/code-host.ts";
import { sharedSortUnstable } from "../../../sema/util.ts";

export class ToExportedNamesOfContentsScan extends Ptr<Pinned<ExportedNames> | null> {
  constructor(private readonly it: Pinned<ContentsScan>) {
    super();
  }

  get(): Pinned<ExportedNames> | null {
    return this.it.exportedNames;
  }

  set(x: Pinned<ExportedNames> | null): void {
    this.it.exportedNames = x;
  }
}

export class ToWrittenNamesOfContentsScan extends Ptr<Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>> | null> {
  constructor(private readonly it: Pinned<ContentsScan>) {
    super();
  }

  get(): Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>> | null {
    return this.it.writtenNames;
  }

  set(x: Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>> | null): void {
    this.it.writtenNames = x;
  }
}

function equalsWorkerNameForm(workerNameForm: WorkerNameForm, workerNameForm2: WorkerNameForm): boolean {
  switch (workerNameForm.kind) {
    case WorkerNameFormKind.AsWritten:
      return workerNameForm2.kind === WorkerNameFormKind.AsWritten;
    case WorkerNameFormKind.FromOwnFolder:
      return workerNameForm2.kind === WorkerNameFormKind.FromOwnFolder;
    case WorkerNameFormKind.OwnFile:
      return workerNameForm2.kind === WorkerNameFormKind.OwnFile;
    case WorkerNameFormKind.Resolved:
      return workerNameForm2.kind === WorkerNameFormKind.Resolved && workerNameForm.value === workerNameForm2.value;
    case WorkerNameFormKind.EmbeddedFile:
      return workerNameForm2.kind === WorkerNameFormKind.EmbeddedFile && workerNameForm.value === workerNameForm2.value;
  }
}

export class ContentsScan implements Value {
  constructor(
    readonly request: Pinned<FinishedFile>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly input: Pinned<ScanInput>,
    readonly found: Inline<Pinned<FileContents>>,
    readonly holdersOfOwnFile: Inline<Pinned<Vec<SymbolId>>>,
    public levelsAboveRoot: usize | null,
    public exportedNames: Pinned<ExportedNames> | null,
    public writtenNames: Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>> | null,
  ) {}

  lookAtConstruction(this: Pinned<ContentsScan>, expression: ExprId): void {
    const { hir, bound } = this.request;
    const kind = hir.exprs[expression].kind;
    let call: u32;
    let callee: u32;
    if (kind.kind === ExprKindTag.New) {
      const call2 = kind.value;
      call = call2;
      callee = hir.calls[call2].callee;
    } else if (kind.kind === ExprKindTag.Call) {
      const call2 = kind.value;
      const heritage = findHeritageOfSuperCall(hir, bound, expression);
      if (heritage !== null) {
        call = call2;
        callee = heritage;
      } else {
        return;
      }
    } else {
      return;
    }
    if (bound.parentOfExpr(expression).kind === ParentKind.None) return;
    const constructor = this.findConstructor(callee);
    if (constructor !== null && constructor === Constructor.Worker) {
      this.addStartOfWorker(expression, call, callee);
      return;
    }
    if (constructor !== null && constructor === Constructor.Url && !this.isWorkerArgument(expression)) {
      const fileNamedByOwnUrl = this.findFileNamedByOwnUrl(call);
      if (fileNamedByOwnUrl !== null) {
        const [nameNode, name] = fileNamedByOwnUrl;
        const name2: ImportSpecifier = { kind: ImportSpecifierKind.Constant, value: name };
        const form: WorkerNameForm = { kind: WorkerNameFormKind.FromOwnFolder };
        this.addNameWrittenElsewhere(expression, nameNode, name2, form);
      }
    }
  }

  addNameWrittenElsewhere(this: Pinned<ContentsScan>, at: ExprId, nameNode: ExprId, name: ImportSpecifier, form: WorkerNameForm): void {
    const request = this.request;
    if (
      isInNodeModules(request.path) ||
      request.analysis.decisions.isDeadExpr(at) ||
      !isWrittenAsValue(request, at) ||
      this.isWorkerArgument(at) ||
      this.findValueHandedOn(at) === null
    )
      return;
    this.found.workerStarts.push(new WorkerStart(at, nameNode, name, form, PlaceOfName.Elsewhere, /* isOnTrust */ false));
  }

  lookAtPathsWrittenFromOwnFolder(this: Pinned<ContentsScan>): void {
    const request = this.request;
    const all = request.analysis.decisions.pathsWrittenFromOwnDirectory;
    for (const [path, name] of all) {
      if (!isPartOfLongerText(request, path)) {
        const name2: ImportSpecifier = { kind: ImportSpecifierKind.Constant, value: name };
        this.addNameWrittenElsewhere(path, path, name2, { kind: WorkerNameFormKind.FromOwnFolder });
      }
    }
  }

  lookAtNameAskedOfResolver(this: Pinned<ContentsScan>, index: usize): void {
    const { hir, analysis, atoms } = this.request;
    const site = analysis.importSites[index];
    const kind = site.kind;
    let call: u32;
    let form: ResolvedForm;
    if (kind.kind === ImportSiteKindTag.RequireResolve) {
      call = kind.value;
      form = ResolvedForm.Path;
    } else if (kind.kind === ImportSiteKindTag.ImportMetaResolve) {
      call = kind.value;
      form = ResolvedForm.Url;
    } else {
      return;
    }
    const kind2 = hir.exprs[call].kind;
    const specifier = site.specifier;
    if (!(kind2.kind === ExprKindTag.Call && specifier.kind === ImportSpecifierKind.Constant)) return;
    const written = kind2.value;
    const name = specifier.value;
    if (hir.calls[written].args.len === 1 && isRelativePath(atoms.bytes(name))) {
      const form2: WorkerNameForm = { kind: WorkerNameFormKind.Resolved, value: form };
      this.addNameWrittenElsewhere(call, site.specifierNode, site.specifier, form2);
    }
  }

  lookAtRelativePath(this: Pinned<ContentsScan>, expression: ExprId, text: SemaAtom): void {
    const request = this.request;
    const bytes = request.atoms.bytes(text);
    if (
      isRelativePath(bytes) &&
      !isModuleOfPlugin(request.path) &&
      endsInNameWithExtension(bytes) &&
      isMadeOfTexts(request, expression) &&
      !isPartOfLongerText(request, expression)
    ) {
      const name: ImportSpecifier = { kind: ImportSpecifierKind.Constant, value: text };
      const form: WorkerNameForm = { kind: WorkerNameFormKind.AsWritten };
      this.addNameWrittenElsewhere(expression, expression, name, form);
    }
  }

  lookAtNamesOfOwnFile(this: Pinned<ContentsScan>): void {
    const { hir, bound, analysis } = this.request;
    if (!bound.mayNameOwnPath()) return;
    const all = hir.exprs;
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const node = all[i];
      if (!analysis.decisions.isDeadExpr(i)) this.lookAtNameOfOwnFile(i, node.kind);
    }
    this.lookAtHoldersOfOwnFile();
  }

  lookAtNameOfOwnFile(this: Pinned<ContentsScan>, mention: ExprId, kind: ExprKind): void {
    const bound = this.request.bound;
    if (
      kind.kind === ExprKindTag.Ident &&
      kind.value === filename &&
      equalsBinding(bound.binding(mention), { kind: BindingTag.CommonJs, value: CommonJsVariable.Filename }) &&
      contentsScanFindSourcePath(this, mention, CommonJsVariable.Filename) !== null
    ) {
      this.lookAtOwnFileHeld(mention, true);
      return;
    }
    if (kind.kind === ExprKindTag.ImportMeta) this.lookAtImportMeta(mention);
  }

  lookAtImportMeta(this: Pinned<ContentsScan>, written: ExprId): void {
    const { hir, bound } = this.request;
    let meta: ExprId = written;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(meta);
      if (parentOfExpr.kind !== ParentKind.Expr) break;
      const above = parentOfExpr.value;
      if (fileInTypeAssertionOperand(hir, above) === null) break;
      meta = above;
    }
    const parentOfExpr = bound.parentOfExpr(meta);
    let member: [ExprId, ExprId, MemberKey] | null;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const above = parentOfExpr.value;
      const key = fileInMemberKey(hir, above);
      member = key !== null ? [above, key[0], key[1]] : null;
    } else {
      member = null;
    }
    if (
      member !== null &&
      ((member[2].kind === MemberKeyKind.Name &&
        (getValueOfMemberKey(member[2]) === url ||
          getValueOfMemberKey(member[2]) === meta_filename ||
          getValueOfMemberKey(member[2]) === path)) ||
        member[2].kind === MemberKeyKind.Computed)
    ) {
      const [read, object] = member;
      if (object === meta) {
        this.lookAtOwnFileHeld(read, true);
        return;
      }
    }
    if (member !== null) {
      const object = member[1];
      if (object === meta) return;
    }
    this.lookAtOwnFileHeld(meta, false);
  }

  lookAtOwnFileHeld(this: Pinned<ContentsScan>, held: ExprId, followsHolder: boolean): void {
    const { hir, bound } = this.request;
    const value = this.findValueHandedOn(held);
    if (value === null) return;
    const parentOfExpr = bound.parentOfExpr(value);
    let holder: PatId | null;
    if (parentOfExpr.kind === ParentKind.VarInit && followsHolder) {
      const declaration = parentOfExpr.value;
      holder = hir.varDecls[declaration].pat;
    } else {
      if (parentOfExpr.kind === ParentKind.Expr) {
        const above = parentOfExpr.value;
        if (makesAnotherValue(hir.exprs[above].kind)) return;
      }
      holder = null;
    }
    const holder2 = holder !== null && this.isStableUnexportedName(holder) ? holder : null;
    const binding = holder2 !== null ? bound.initializedBinding(holder2) : null;
    if (binding !== null && binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      this.holdersOfOwnFile.push(symbol);
      return;
    }
    const name: ImportSpecifier = { kind: ImportSpecifierKind.Unknown };
    const form: WorkerNameForm = { kind: WorkerNameFormKind.OwnFile };
    this.addNameWrittenElsewhere(value, held, name, form);
  }

  lookAtHoldersOfOwnFile(this: Pinned<ContentsScan>): void {
    const holders = pinned(this.holdersOfOwnFile.taken());
    if (holders.length === 0) return;
    sharedSortUnstable<SymbolId>(holders.all(), u32Cmp);
    const hir = this.request.hir;
    const end = hir.exprs.length;
    for (let read = 0; read < end; read++) {
      const symbol = hir.exprs[read].kind.kind === ExprKindTag.Ident ? this.findSymbolRead(read) : null;
      if (symbol !== null && !(searchBy(holders.all(), x => symbolIdCmp(x, symbol)) instanceof ThrownUsize))
        this.lookAtOwnFileHeld(read, false);
    }
  }

  findValueHandedOn(this: Pinned<ContentsScan>, written: ExprId): ExprId | null {
    let value: ExprId = written;
    for (;;) {
      const callGiven = this.findCallGiven(value);
      if (callGiven === null) break;
      const [made, call] = callGiven;
      if (this.spellsSameFile(call)) {
        value = this.findTextOfUrl(made) ?? made;
      } else {
        if (this.callsBuiltin(call)) return null;
        break;
      }
    }
    return value;
  }

  findTextOfUrl(this: Pinned<ContentsScan>, url: ExprId): ExprId | null {
    const { hir, bound, atoms } = this.request;
    const parentOfExpr = bound.parentOfExpr(url);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const above = parentOfExpr.value;
    const key = fileInMemberKey(hir, above);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (object === url) {
        const bytes = atoms.bytes(name);
        return isText(bytes, "href") || isText(bytes, "pathname") ? above : null;
      }
    }
    return null;
  }

  findCallGiven(this: Pinned<ContentsScan>, value: ExprId): [ExprId, CallId] | null {
    const { hir, bound } = this.request;
    let node: ExprId = value;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(node);
      if (parentOfExpr.kind !== ParentKind.Expr) return null;
      const parent = parentOfExpr.value;
      if (fileInTypeAssertionOperand(hir, parent) !== null) {
        node = parent;
        continue;
      }
      const kind = hir.exprs[parent].kind;
      if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return null;
      const call = kind.value;
      const range = hir.calls[call].args.range();
      const all = hir.ids;
      const [from, to] = range;
      const isArgument = anyFrom(from, to, i => exprIdFrom(all[i]) === node);
      return isArgument ? [parent, call] : null;
    }
  }

  callsBuiltin(this: Pinned<ContentsScan>, call: CallId): boolean {
    const hir = this.request.hir;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const builtin = this.findBuiltinThatMayBeNamed(callee);
    return (builtin !== null && lookupEntry(builtin).origin === Origin.Host) || this.isExportOfRuntimeModule(callee);
  }

  isExportOfRuntimeModule(this: Pinned<ContentsScan>, callee: ExprId): boolean {
    const hir = this.request.hir;
    const key = fileInMemberKey(hir, callee);
    const holder = key !== null ? fileInSkipTypeAssertions(hir, key[0]) : callee;
    const kind = hir.exprs[holder].kind;
    let load: usize | null;
    if (kind.kind === ExprKindTag.Ident) {
      const symbol = this.findSymbolRead(holder);
      load = symbol !== null ? this.findLoadThatFills(symbol) : null;
    } else {
      load = this.findLoadAt(holder);
    }
    return load !== null && loadsRuntimeModule(this.request.resolutions[load]);
  }

  findLoadThatFills(this: Pinned<ContentsScan>, symbol: SymbolId): usize | null {
    const { hir, bound, analysis } = this.request;
    const decls = bound.symbol(symbol).decls;
    let import_: ImportId | null;
    if (decls.length === 1 && (decls[0].kind === DeclKind.ImportNamespace || decls[0].kind === DeclKind.ImportDefault)) {
      const import2 = getValueOfDecl(decls[0]);
      import_ = import2;
    } else {
      const item = decls.length === 1 ? decls[0] : null;
      if (decls.length === 1 && item !== null && item.kind === DeclKind.ImportSpec) {
        const specifier = item.value;
        import_ = hir.importSpecs[specifier].import_;
      } else {
        import_ = null;
      }
    }
    if (import_ !== null) return analysis.importSiteIndex({ kind: ImportSiteKindTag.Import, value: import_ });
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (
      bindingInitializer.kind === BindingInitializerKind.Expression ||
      bindingInitializer.kind === BindingInitializerKind.PatternProperty
    ) {
      const source =
        bindingInitializer.kind === BindingInitializerKind.Expression
          ? bindingInitializer.value
          : bindingInitializer.kind === BindingInitializerKind.PatternProperty
            ? bindingInitializer.source
            : unreachable();
      return this.findLoadAt(fileInSkipTypeAssertions(hir, source));
    }
    return null;
  }

  findLoadAt(this: Pinned<ContentsScan>, call: ExprId): usize | null {
    "use inline";
    const { hir, analysis } = this.request;
    if (hir.exprs[call].kind.kind === ExprKindTag.Call) return analysis.importSiteOfCall(call);
    return null;
  }

  spellsSameFile(this: Pinned<ContentsScan>, call: CallId): boolean {
    const hir = this.request.hir;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const urls = workerBuiltins().urls;
    const export_ = urls !== null ? this.findExportNamed(callee, urls) : null;
    return (
      hir.calls[call].args.len === 1 &&
      ((export_ !== null && (export_ === fileURLToPath || export_ === pathToFileURL)) ||
        this.findConstructorCalled(call) === Constructor.Url)
    );
  }

  lookAtNameOfWorkerConstructor(this: Pinned<ContentsScan>, expression: ExprId): void {
    if (this.request.bound.parentOfExpr(expression).kind === ParentKind.None) return;
    this.found.namesWorkerConstructor = true;
    const more = !this.isConstructedOrOnlyTested(expression);
    this.found.handsWorkerConstructorOn ||= more;
  }

  findNodeOfSite(this: Pinned<ContentsScan>, kind: ImportSiteKind): NodeData {
    const hir = this.request.hir;
    switch (kind.kind) {
      case ImportSiteKindTag.Import: {
        const import_ = kind.value;
        return { kind: NodeDataKind.Stmt, value: hir.imports[import_].stmt };
      }
      case ImportSiteKindTag.ExportFrom: {
        const export_ = kind.value;
        return { kind: NodeDataKind.Stmt, value: hir.exports[export_].stmt };
      }
      case ImportSiteKindTag.ExportStar: {
        const statement = kind.value;
        return { kind: NodeDataKind.Stmt, value: statement };
      }
      case ImportSiteKindTag.ImportEquals: {
        const import_ = kind.value;
        const list = hir.importEquals;
        return { kind: NodeDataKind.Stmt, value: (list !== null ? list.all() : [])[import_].stmt };
      }
      default: {
        const exprId = importSiteKindCall(kind);
        return exprId !== null ? { kind: NodeDataKind.Expr, value: exprId } : { kind: NodeDataKind.None };
      }
    }
  }

  noteNodeWorkerHandedOn(this: Pinned<ContentsScan>, at: NodeData): void {
    "use inline";
    this.found.namesWorkerConstructor = true;
    this.found.handsWorkerConstructorOn = true;
    this.found.nodeWorkersOutOfSight.push(new NodeWorkerOutOfSight(at, false));
  }

  lookAtLoadsOfWorkerThreads(this: Pinned<ContentsScan>): void {
    const { hir, bound, analysis } = this.request;
    const resolutions = this.request.resolutions;
    const threads = workerBuiltins().threads;
    if (threads === null) return;
    let boundAt: NodeData | null = null;
    let escapesAt: NodeData | null = null;
    let isLoadedByUncertainName: boolean = false;
    const all = analysis.importSites;
    const count = Math.min(all.length, resolutions.length);
    for (let i = 0; i < count; i++) {
      const site = all[i];
      const resolution = resolutions[i];
      if (!mayLoad(resolution, threads)) continue;
      const isCertain2 = resolution.kind === SiteResolutionKind.Constant;
      const kind = site.kind;
      switch (kind.kind) {
        case ImportSiteKindTag.Import:
        case ImportSiteKindTag.Require:
        case ImportSiteKindTag.ImportMetaRequire:
        case ImportSiteKindTag.GetBuiltinModule:
          if (isCertain2) {
            if (boundAt === null) boundAt = this.findNodeOfSite(site.kind);
            continue;
          }
          if (isCertain2) {
            if (escapesAt === null) escapesAt = this.findNodeOfSite(site.kind);
            continue;
          }
          break;
        case ImportSiteKindTag.ExportFrom: {
          const export_ = kind.value;
          if (isCertain2) {
            const self = hir.exports[export_].items;
            const from = self.start;
            const end = (self.start + self.len) >>> 0;
            const escapes = anyFrom(from, end, i2 => {
              const exportSpec = hir.exportSpecs[exportSpecIdFrom(i2)];
              const leadsToConstructor = exportSpec.local === KNOWN_default || this.isNameOfWorker(exportSpec.local);
              return !exportSpec.typeOnly && leadsToConstructor;
            });
            if (escapes && escapesAt === null) escapesAt = this.findNodeOfSite(site.kind);
            continue;
          }
          if (isCertain2) {
            if (escapesAt === null) escapesAt = this.findNodeOfSite(site.kind);
            continue;
          }
          break;
        }
        case ImportSiteKindTag.RequireResolve:
        case ImportSiteKindTag.ImportMetaResolve:
        case ImportSiteKindTag.MockModule:
        case ImportSiteKindTag.JsxRuntime:
        case ImportSiteKindTag.JsxPackage:
          continue;
        case ImportSiteKindTag.ExportStar:
        case ImportSiteKindTag.ImportEquals:
        case ImportSiteKindTag.ImportCall:
        case ImportSiteKindTag.ImportByTestRunner:
        case ImportSiteKindTag.RequireByTestRunner:
          if (isCertain2) {
            if (escapesAt === null) escapesAt = this.findNodeOfSite(site.kind);
            continue;
          }
          break;
      }
      isLoadedByUncertainName = true;
    }
    if (boundAt !== null && escapesAt === null) {
      const end = hir.exportSpecs.length;
      const list = hir.importEquals;
      const end2 = (list !== null ? list.all() : []).length;
      const implicitReferences = bound.runtime.implicitReferences();
      let escapes = bound.runtime.evalScopes().some(x => !analysis.decisions.isDeadExpr(x[0]));
      if (!escapes) {
        let found: boolean = false;
        const vec = pinned(new Vec<Binding>());
        for (let i = 0; i < end; i++) vec.push(bound.exportedBinding(i));
        for (let item = 0; item < end2; item++) {
          const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: item });
          const isEvaluated = searchBy(analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
          const binding = isEvaluated ? bound.entityRootBinding(item) : null;
          if (binding === null) continue;
          vec.push(binding);
        }
        for (const implicitReference of implicitReferences) {
          const node = implicitReference.node;
          if (node.kind === NodeDataKind.Expr && analysis.decisions.isDeadExpr(node.value)) continue;
          vec.push(implicitReference.binding);
        }
        for (const binding of vec.all()) {
          if (binding.kind === BindingTag.Symbol && (this.holdsWorkerThreads(binding.value) || this.holdsNodeWorker(binding.value))) {
            found = true;
            break;
          }
        }
        escapes = found;
      }
      escapesAt = escapes ? boundAt : null;
    }
    if (isLoadedByUncertainName) {
      this.found.namesWorkerConstructor = true;
      this.found.handsWorkerConstructorOn = true;
    }
    if (escapesAt !== null) {
      this.noteNodeWorkerHandedOn(escapesAt);
      return;
    }
    if (boundAt === null) return;
    const end = hir.exprs.length;
    for (let expression = 0; expression < end; expression++) {
      const kind = hir.exprs[expression].kind;
      const mayNamePart =
        kind.kind === ExprKindTag.Ident ||
        kind.kind === ExprKindTag.Dot ||
        kind.kind === ExprKindTag.Index ||
        kind.kind === ExprKindTag.Call;
      if (!mayNamePart || analysis.decisions.isDeadExpr(expression) || bound.parentOfExpr(expression).kind === ParentKind.None) continue;
      const isNodeWorker = this.isNodeWorker(expression);
      let isHandedOn: boolean;
      if (isNodeWorker) {
        this.found.namesWorkerConstructor = true;
        isHandedOn = !this.isConstructedOrOnlyTested(expression);
      } else {
        isHandedOn = this.namesWorkerThreads(expression) && !this.readsOnlyNamedMembers(expression);
      }
      if (isHandedOn) {
        this.noteNodeWorkerHandedOn({ kind: NodeDataKind.Expr, value: expression });
        return;
      }
    }
  }

  findBuiltinThatMayBeNamed(this: Pinned<ContentsScan>, expression: ExprId): BuiltinId | null {
    const ofExpr = this.builtins.ofExpr(expression);
    if (ofExpr !== null && (ofExpr.kind === ResolvedKind.Builtin || ofExpr.kind === ResolvedKind.DynamicGlobal)) return ofExpr.value.id;
    if (ofExpr !== null && ofExpr.kind === ResolvedKind.Intrinsic && ofExpr.value.kind === IntrinsicKind.Builtin) return ofExpr.value.value;
    if (ofExpr !== null && ofExpr.kind === ResolvedKind.Intrinsic) return null;
    return this.findMemberOfDynamicGlobal(expression);
  }

  findMemberOfDynamicGlobal(this: Pinned<ContentsScan>, member: ExprId): BuiltinId | null {
    const { hir, atoms } = this.request;
    const key = fileInMemberKey(hir, member);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const object2 = fileInSkipTypeAssertions(hir, object);
    const ofExpr = this.builtins.ofExpr(object2);
    if (ofExpr === null) return null;
    if (ofExpr.kind !== ResolvedKind.DynamicGlobal) return null;
    const holder = ofExpr.value;
    if (!hasFlag(holder.id, BUILTIN_FLAGS_IS_GLOBAL_OBJECT)) return null;
    const builtinName = findName(atoms.bytes(name));
    if (builtinName === null) return null;
    return aotBuiltinTableGlobal(builtinName);
  }

  lookAtConstructionsBehindModuleHandedOn(this: Pinned<ContentsScan>): void {
    const { hir, bound, analysis } = this.request;
    if (!this.found.handsWorkerConstructorOn) return;
    const end = hir.exprs.length;
    for (let expression = 0; expression < end; expression++) {
      const kind = hir.exprs[expression].kind;
      if (kind.kind !== ExprKindTag.New) continue;
      const call = kind.value;
      const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
      const key = fileInMemberKey(hir, callee);
      if (!(key !== null && key[1].kind === MemberKeyKind.Name)) continue;
      const member = getValueOfMemberKey(key[1]);
      if (
        this.isNameOfWorker(member) &&
        !analysis.decisions.isDeadExpr(expression) &&
        bound.parentOfExpr(expression).kind !== ParentKind.None &&
        this.findConstructorCalled(call) === null
      )
        this.addStartOfWorker(expression, call, hir.calls[call].callee);
    }
  }

  findConstructorCalled(this: Pinned<ContentsScan>, call: CallId): Constructor | null {
    return this.findConstructor(this.request.hir.calls[call].callee);
  }

  /** `class A extends Worker {}`: `new A(..)` hands its arguments to `Worker`. */
  findInheritedConstructor(this: Pinned<ContentsScan>, callee: ExprId): ExprId {
    const { hir, bound } = this.request;
    const met = pinned(HashSet.default2<ClassId, typeof OfClassId>(OfClassId));
    for (;;) {
      callee = fileInSkipTypeAssertions(hir, callee);
      const kind = hir.exprs[callee].kind;
      let class_: ClassId | null;
      if (kind.kind === ExprKindTag.Class) {
        class_ = kind.value;
      } else if (kind.kind === ExprKindTag.Ident) {
        const symbol = this.findSymbolRead(callee);
        if (symbol !== null && bound.isStableBinding(symbol)) {
          const bindingInitializer = bound.bindingInitializer(hir, symbol);
          if (bindingInitializer.kind === BindingInitializerKind.Class) class_ = bindingInitializer.value;
          else class_ = null;
        } else {
          class_ = null;
        }
      } else {
        class_ = null;
      }
      // A ring of classes constructs nothing.
      const classId = class_ !== null ? (met.insert(class_) ? class_ : null) : null;
      const heritage = classId !== null ? findHeritageConstructed(hir, bound, classId) : null;
      if (heritage !== null) callee = heritage;
      else return callee;
    }
  }

  findConstructor(this: Pinned<ContentsScan>, callee: ExprId): Constructor | null {
    const known = workerBuiltins();
    const callee2 = this.findInheritedConstructor(callee);
    const builtin = this.findBuiltinThatMayBeNamed(callee2);
    const id = builtin !== null ? canonicalId(builtin) : null;
    if (id !== null && known.constructor_ === id) return Constructor.Worker;
    if (id !== null && known.urlConstructor === id) return Constructor.Url;
    return this.isNodeWorker(callee2) ? Constructor.Worker : null;
  }

  addStartOfWorker(this: Pinned<ContentsScan>, construction: ExprId, call: CallId, callee: ExprId): void {
    const hir = this.request.hir;
    this.found.namesWorkerConstructor = true;
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let arguments_ = subarray(all, from, to);
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    if (left.length === 0) return;
    const argument = left[0];
    const left2 = arguments_;
    if (left2.length > 0) arguments_ = subarray(left2, 1);
    const options = left2.length > 0 ? left2[0] : null;
    if (options !== null) this.addPreloads(construction, options);
    const [name, form] = this.findNameGivenToWorker(argument);
    const isCodeKnown = contentsScanAddCodeGivenToWorker(this, argument, options, name);
    const callee2 = this.findInheritedConstructor(callee);
    const builtin = this.findBuiltinThatMayBeNamed(callee2);
    const isOfWeb = builtin !== null && workerBuiltins().constructor_ === canonicalId(builtin);
    const isToldToEvaluate = options !== null && contentsScanIsToldToEvaluate(this, options);
    const isNameInSight = form.kind === WorkerNameFormKind.OwnFile || !this.mayBeOutOfSight(name);
    const mayBeOutOfSight = isToldToEvaluate || !isNameInSight;
    if (mayBeOutOfSight && isCodeKnown) {
      this.found.knownCodeWorkers.push(construction);
    } else if (mayBeOutOfSight && !isCodeKnown && !isOfWeb) {
      this.found.nodeWorkersOutOfSight.push(new NodeWorkerOutOfSight({ kind: NodeDataKind.Expr, value: construction }, isToldToEvaluate));
    } else if (!mayBeOutOfSight && !isOfWeb) {
      this.found.namedNodeWorkers.push(construction);
    }
    if (this.isInlineWorkerSource(name)) {
      this.found.startsWorkerOutOfSight = true;
      return;
    }
    const isOnTrust = this.isWorkerNamedOnTrust(argument, form);
    this.found.startsWorkerOutOfSight ||= !isNameInSight || isOnTrust;
    this.found.workerStarts.push(
      new WorkerStart(/* at */ construction, /* nameNode */ argument, name, form, PlaceOfName.Constructor, isOnTrust),
    );
  }

  addPreloads(this: Pinned<ContentsScan>, construction: ExprId, options: ExprId): void {
    const { hir, atoms } = this.request;
    const literals = pinned(vecOf<u32>([this.findValueUnderName(options)]));
    let lookedAt: usize = 0;
    for (;;) {
      if (lookedAt >= literals.length) break;
      const literal = literals.room[lookedAt];
      lookedAt++;
      const kind = hir.exprs[literal].kind;
      if (kind.kind !== ExprKindTag.Object) continue;
      const properties = kind.value;
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      for (let i = from; i < end; i++) {
        const property = hir.props[propIdFrom(i)];
        const { kind: x, key: x2 } = property;
        if (x === PropKind.Spread) {
          const spread = this.findValueUnderName(property.value);
          if (!literals.all().includes(spread)) literals.push(spread);
        } else if ((x === PropKind.Init || x === PropKind.Shorthand) && x2.kind === PropKeyKind.Name) {
          const name = x2.value;
          if (isText(atoms.bytes(name), "preload")) this.addFilesPreloaded(construction, property.value);
        }
      }
    }
  }

  addFilesPreloaded(this: Pinned<ContentsScan>, construction: ExprId, preload: ExprId): void {
    const hir = this.request.hir;
    const values = pinned(vecOf<u32>([this.findValueUnderName(preload)]));
    let lookedAt: usize = 0;
    for (;;) {
      if (lookedAt >= values.length) break;
      const nameNode = values.room[lookedAt];
      lookedAt++;
      const kind = hir.exprs[nameNode].kind;
      let held: Pinned<Vec<ExprId>>;
      switch (kind.kind) {
        case ExprKindTag.Array: {
          const held2 = kind.value;
          const range = held2.range();
          const all = hir.ids;
          const [from, to] = range;
          const vec = pinned(new Vec<u32>());
          vec.reserve(Math.max(to - from, 0));
          for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
          held = vec;
          break;
        }
        case ExprKindTag.Spread: {
          const held2 = kind.value;
          held = vecOf<u32>([held2]);
          break;
        }
        case ExprKindTag.Cond: {
          const branches2 = fileInBranches(hir, kind.branches);
          held = vecOf<u32>([branches2.yes, branches2.no]);
          break;
        }
        default:
          held = new Vec<u32>();
      }
      for (const held2 of held.all()) {
        const held3 = this.findValueUnderName(held2);
        if (!values.all().includes(held3)) values.push(held3);
      }
      const filePreloaded = this.findFilePreloaded(nameNode);
      if (filePreloaded !== null) {
        const [name, form] = filePreloaded;
        this.found.workerStarts.push(
          new WorkerStart(
            /* at */ construction,
            nameNode,
            { kind: ImportSpecifierKind.Constant, value: name },
            form,
            PlaceOfName.Preload,
            /* isOnTrust */ false,
          ),
        );
      }
    }
  }

  findFilePreloaded(this: Pinned<ContentsScan>, written: ExprId): [SemaAtom, WorkerNameForm] | null {
    const { hir, analysis, atoms } = this.request;
    const text = this.findConstantText(written);
    if (text !== null) return [text, { kind: WorkerNameFormKind.AsWritten }];
    const result = analysis.decisions.pathsWrittenFromOwnDirectory.find(item => item[0] === written) ?? null;
    if (result !== null) {
      const path = result[1];
      return [path, { kind: WorkerNameFormKind.FromOwnFolder }];
    }
    const load = this.findLoadAt(written);
    if (load !== null) {
      const site = analysis.importSites[load];
      const { kind: x, specifier: x2 } = site;
      if (x.kind === ImportSiteKindTag.RequireResolve && x2.kind === ImportSpecifierKind.Constant) {
        const name = x2.value;
        return [name, { kind: WorkerNameFormKind.Resolved, value: ResolvedForm.Path }];
      }
      if (x.kind === ImportSiteKindTag.ImportMetaResolve && x2.kind === ImportSpecifierKind.Constant) {
        const name = x2.value;
        return [name, { kind: WorkerNameFormKind.Resolved, value: ResolvedForm.Url }];
      }
      return null;
    }
    const kind = hir.exprs[written].kind;
    const key = fileInMemberKey(hir, written);
    let url: ExprId;
    if (kind.kind === ExprKindTag.Call && this.spellsSameFile(kind.value)) {
      const call = kind.value;
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      if (rangeFrom >= to) return null;
      url = exprIdFrom(ids[rangeFrom]);
    } else {
      done2: {
        if (key !== null && key[1].kind === MemberKeyKind.Name) {
          const keyUrl = key[0];
          const name = getValueOfMemberKey(key[1]);
          const bytes = atoms.bytes(name);
          if (isText(bytes, "href") || isText(bytes, "pathname")) {
            url = keyUrl;
            break done2;
          }
        }
        url = written;
      }
    }
    const id = this.findValueUnderName(url);
    const kind2 = hir.exprs[id].kind;
    if (kind2.kind === ExprKindTag.New) {
      const call = kind2.value;
      if (this.findConstructorCalled(call) === Constructor.Url) {
        const fileByUrl = this.findFileByUrl(call);
        if (fileByUrl === null) return null;
        const name = fileByUrl[1];
        return [name, { kind: WorkerNameFormKind.FromOwnFolder }];
      }
    }
    return null;
  }

  findValueUnderName(this: Pinned<ContentsScan>, expression: ExprId): ExprId {
    const { hir, bound } = this.request;
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    const symbol = hir.exprs[expression2].kind.kind === ExprKindTag.Ident ? this.findSymbolRead(expression2) : null;
    const bindingInitializer = symbol !== null ? bound.bindingInitializer(hir, symbol) : null;
    if (bindingInitializer !== null && bindingInitializer.kind === BindingInitializerKind.Expression) {
      return fileInSkipTypeAssertions(hir, bindingInitializer.value);
    }
    return expression2;
  }

  findNameGivenToWorker(this: Pinned<ContentsScan>, argument: ExprId): [ImportSpecifier, WorkerNameForm] {
    const { hir, analysis } = this.request;
    const site = this.findImportOfEmbeddedFile(argument);
    if (site !== null) {
      const name = analysis.importSites[site].specifier;
      return [name, { kind: WorkerNameFormKind.EmbeddedFile, value: site >>> 0 }];
    }
    const found = analysis.findNameOfWorker(argument);
    let name: ImportSpecifier;
    if (found !== null) {
      name = found.name;
    } else {
      const text = this.findConstantText(argument);
      if (text !== null) name = { kind: ImportSpecifierKind.Constant, value: text };
      else name = analysis.decisions.specifier(argument);
    }
    if (name.kind === ImportSpecifierKind.Unknown) {
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, argument)].kind;
      if (kind.kind === ExprKindTag.New) {
        const call = kind.value;
        if (this.findConstructorCalled(call) === Constructor.Url) {
          const fileByUrl = this.findFileByUrl(call);
          if (fileByUrl !== null) {
            const name = fileByUrl[1];
            const name2: ImportSpecifier = { kind: ImportSpecifierKind.Constant, value: name };
            return [name2, { kind: WorkerNameFormKind.FromOwnFolder }];
          }
        }
      }
    }
    if (analysis.alternativesOf(name).some(x => (x as ImportSpecifier).kind === ImportSpecifierKind.Unknown)) {
      if (this.spellsOwnFile(argument)) return [{ kind: ImportSpecifierKind.Unknown }, { kind: WorkerNameFormKind.OwnFile }];
      // A Worker of a package may never start, and its file may load by names that open the program.
      if (isInNodeModules(this.request.path)) return [{ kind: ImportSpecifierKind.Unknown }, { kind: WorkerNameFormKind.AsWritten }];
    }
    const analysisForm = analysis.findResolvedForm(argument);
    const form: WorkerNameForm =
      analysisForm !== null
        ? { kind: WorkerNameFormKind.Resolved, value: analysisForm }
        : analysisForm === null && analysis.isPathFromOwnDirectory(argument)
          ? { kind: WorkerNameFormKind.FromOwnFolder }
          : { kind: WorkerNameFormKind.AsWritten };
    return [name, form];
  }

  isWorkerNamedOnTrust(this: Pinned<ContentsScan>, argument: ExprId, form: WorkerNameForm): boolean {
    const bound = this.request.bound;
    const found = this.request.analysis.findNameOfWorker(argument);
    if (found !== null) return found.isOnTrust;
    const namesOwnFolder = form.kind === WorkerNameFormKind.OwnFile || form.kind === WorkerNameFormKind.FromOwnFolder;
    return namesOwnFolder && bound.importMetaMayBeModified();
  }

  /** A function that stores a path of its parameter may get the `import.meta` of another file. */
  lookAtPathStored(this: Pinned<ContentsScan>, op: BinOp | null, target: ExprId): void {
    const { hir, bound } = this.request;
    const target2 = fileInSkipTypeAssertions(hir, target);
    const key = fileInMemberKey(hir, target2);
    if (!(
      key !== null &&
      key[1].kind === MemberKeyKind.Name &&
      (getValueOfMemberKey(key[1]) === meta_dir ||
        getValueOfMemberKey(key[1]) === meta_dirname ||
        getValueOfMemberKey(key[1]) === meta_filename)
    ))
      return;
    const object = key[0];
    const binding = bound.binding(fileInSkipTypeAssertions(hir, object));
    let isParameter: boolean = false;
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      const decls = bound.symbol(symbol).decls;
      const item = decls.length === 1 ? decls[0] : null;
      if (decls.length === 1 && item !== null && item.kind === DeclKind.Param) isParameter = true;
    }
    const isStored = !(op !== null && (op === BinOp.Nullish || op === BinOp.Or));
    this.found.storesPathOfParameter ||= isParameter && isStored;
  }

  spellsOwnFile(this: Pinned<ContentsScan>, written: ExprId): boolean {
    const { hir, bound } = this.request;
    if (bound.writesImportMetaPath()) return false;
    const follow = (written: ExprId): ExprId => {
      const written2 = fileInSkipTypeAssertions(hir, written);
      const isStoredAgain =
        hir.exprs[written2].kind.kind === ExprKindTag.Ident &&
        isSomeAnd(this.findSymbolRead(written2), symbolRead => !bound.isStableBinding(symbolRead));
      if (isStoredAgain) return written2;
      return this.findValueUnderName(written2);
    };
    const passed = pinned(new Vec<u32>());
    let value: ExprId = follow(written);
    for (;;) {
      const kind = hir.exprs[value].kind;
      if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) break;
      const call = kind.value;
      if (!this.spellsSameFile(call)) break;
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      if (rangeFrom >= to) break;
      const given = exprIdFrom(ids[rangeFrom]);
      if (!!passed.all().includes(value)) break;
      passed.push(value);
      value = follow(given);
    }
    return this.namesOwnUrl(value);
  }

  isInlineWorkerSource(this: Pinned<ContentsScan>, name: ImportSpecifier): boolean {
    const { analysis, atoms } = this.request;
    const found = analysis.alternativesOf(name).every(item => {
      if (!(item.kind === ImportSpecifierKind.Constant || item.kind === ImportSpecifierKind.Pattern)) return false;
      const start =
        item.kind === ImportSpecifierKind.Constant ? item.value : item.kind === ImportSpecifierKind.Pattern ? item.prefix : unreachable();
      return isNameOfText(atoms.bytes(start));
    });
    return found;
  }

  mayBeOutOfSight(this: Pinned<ContentsScan>, name: ImportSpecifier): boolean {
    return this.request.analysis.alternativesOf(name).some(x => x.kind === ImportSpecifierKind.Unknown || this.isInlineWorkerSource(x));
  }

  findConstantText(this: Pinned<ContentsScan>, expression: ExprId): SemaAtom | null {
    const { hir, analysis } = this.request;
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    const constant = analysis.decisions.constant(hir, expression2);
    if (
      (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
      (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
    ) {
      const text = getValueOfConstant(getValueOfFoldedValue(constant));
      return text;
    }
    return null;
  }

  findImportOfEmbeddedFile(this: Pinned<ContentsScan>, argument: ExprId): usize | null {
    const { hir, bound, analysis, atoms } = this.request;
    const isLookedUpAtRunTime = (name: ExprId): boolean => bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: name }) !== null;
    const argument2 = fileInSkipTypeAssertions(hir, argument);
    const value = this.findValueUnderName(argument2);
    if (value !== argument2) {
      const holder = this.findSymbolRead(argument2);
      if (holder === null) return null;
      if (!bound.isStableBinding(holder) || isLookedUpAtRunTime(argument2)) return null;
    }
    const key = fileInMemberKey(hir, value);
    let name: u32;
    let isMember: boolean;
    done: {
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const namespace = key[0];
        const member = getValueOfMemberKey(key[1]);
        if (member === KNOWN_default) {
          name = fileInSkipTypeAssertions(hir, namespace);
          isMember = true;
          break done;
        }
      }
      if (key !== null) return null;
      name = value;
      isMember = false;
    }
    if (hir.exprs[name].kind.kind !== ExprKindTag.Ident) return null;
    const symbolRead = this.findSymbolRead(name);
    if (symbolRead === null) return null;
    const decls = bound.symbol(symbolRead).decls;
    const item = decls.length === 1 ? decls[0] : null;
    const declsItem = decls.length === 1 ? decls[0] : null;
    const item2 = decls.length === 1 ? decls[0] : null;
    const item3 = decls.length === 1 ? decls[0] : null;
    let import_: ImportId;
    if (
      (decls.length === 1 && item !== null && item.kind === DeclKind.ImportDefault && !isMember) ||
      (decls.length === 1 && declsItem !== null && declsItem.kind === DeclKind.ImportNamespace && isMember)
    ) {
      const import2 =
        decls.length === 1 && item !== null && item.kind === DeclKind.ImportDefault && !isMember
          ? getValueOfDecl(item2!)
          : decls.length === 1 && declsItem !== null && declsItem.kind === DeclKind.ImportNamespace && isMember
            ? getValueOfDecl(item3!)
            : unreachable();
      import_ = import2;
    } else {
      const item = decls.length === 1 ? decls[0] : null;
      if (
        decls.length === 1 &&
        item !== null &&
        item.kind === DeclKind.ImportSpec &&
        !isMember &&
        hir.importSpecs[item.value].imported === KNOWN_default
      ) {
        const specifier = item.value;
        import_ = hir.importSpecs[specifier].import_;
      } else {
        return null;
      }
    }
    if (isLookedUpAtRunTime(name)) return null;
    const written = fileInImportAttribute(hir, hir.imports[import_].attributes, KNOWN_type);
    if (written === null) return null;
    if (loaderFromString(atoms.bytes(written)) !== Loader.File) return null;
    return analysis.importSiteIndex({ kind: ImportSiteKindTag.Import, value: import_ });
  }

  /** The name of a file whose URL is spelled as the path of that file. */
  findFileNamedByOwnUrl(this: Pinned<ContentsScan>, call: CallId): [ExprId, SemaAtom] | null {
    const fileByUrl = this.findFileByUrl(call);
    if (fileByUrl === null) return null;
    const [written, name] = fileByUrl;
    const text2 = this.findConstantText(written);
    if (text2 === null) return null;
    const text = this.request.atoms.bytes(text2);
    return isPlainRelativePath(text) ? [written, name] : null;
  }

  findFileByUrl(this: Pinned<ContentsScan>, call: CallId): [ExprId, SemaAtom] | null {
    const { hir, bound, atoms } = this.request;
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let arguments_ = subarray(all, from, to);
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    if (left.length === 0) return null;
    const written = left[0];
    const left2 = arguments_;
    if (left2.length > 0) arguments_ = subarray(left2, 1);
    if (left2.length === 0) return null;
    const base = left2[0];
    if (!this.namesOwnUrl(base) || bound.writesImportMetaPath()) return null;
    const text2 = this.findConstantText(written);
    let text: Pinned<Buf>;
    if (text2 !== null) {
      text = Buf.of(atoms.bytes(text2));
    } else {
      const buf = contentsScanFindText(this, written, pinned(new Vec<u32>()));
      if (buf === null) return null;
      text = buf;
    }
    const path = decodeRelativeUrl(text.bytes());
    if (path === null) return null;
    const name = startsWithText(path.bytes(), "./")
      ? atoms.intern(path.bytes())
      : atoms.intern(concat(letters("./"), path.bytes()).bytes());
    return [written, name];
  }

  namesOwnUrl(this: Pinned<ContentsScan>, expression: ExprId): boolean {
    const hir = this.request.hir;
    const known = workerBuiltins();
    const findBuiltin = (expression: ExprId): BuiltinId | null => {
      const expression2 = fileInSkipTypeAssertions(hir, expression);
      const builtin = this.builtins.builtinOfExpression(expression2);
      return builtin !== null ? canonicalId(builtin) : null;
    };
    const builtin = findBuiltin(expression);
    if (builtin !== null) return known.ownUrl === builtin;
    const importMeta: BuiltinId | null = canonicalId(BuiltinId.ImportMeta);
    const member = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, expression));
    if (member !== null && member[1].kind === MemberKeyKind.Name) {
      const object = member[0];
      const name = getValueOfMemberKey(member[1]);
      if (findBuiltin(object) === importMeta && this.isNamed(name, known.nameOfOwnUrl)) return true;
    }
    return false;
  }

  isWorkerArgument(this: Pinned<ContentsScan>, url: ExprId): boolean {
    const { hir, bound } = this.request;
    let node: ExprId = url;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(node);
      if (parentOfExpr.kind !== ParentKind.Expr) return false;
      const parent = parentOfExpr.value;
      if (fileInTypeAssertionOperand(hir, parent) !== null) {
        node = parent;
        continue;
      }
      const kind = hir.exprs[parent].kind;
      if (kind.kind !== ExprKindTag.New) return false;
      const call = kind.value;
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      return rangeFrom < to && exprIdFrom(ids[rangeFrom]) === node && this.findConstructorCalled(call) === Constructor.Worker;
    }
  }

  isConstructedOrOnlyTested(this: Pinned<ContentsScan>, mention: ExprId): boolean {
    const { hir, bound } = this.request;
    let node: ExprId = mention;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(node);
      let parent: ExprId;
      switch (parentOfExpr.kind) {
        case ParentKind.Expr:
          parent = parentOfExpr.value;
          break;
        case ParentKind.Stmt: {
          const statement = parentOfExpr.value;
          return isConditionOrUnused(hir, node, statement);
        }
        case ParentKind.VarInit: {
          const declaration = parentOfExpr.value;
          const name = hir.varDecls[declaration].pat;
          if (!this.isStableUnexportedName(name)) return false;
          const initializedBinding = bound.initializedBinding(name);
          return initializedBinding.kind === BindingTag.Symbol && this.holdsNodeWorker(initializedBinding.value);
        }
        default:
          return false;
      }
      const kind = hir.exprs[parent].kind;
      matched: {
        if (fileInTypeAssertionOperand(hir, parent) !== null) break matched;
        switch (kind.kind) {
          case ExprKindTag.New: {
            const call = kind.value;
            return fileInSkipTypeAssertions(hir, hir.calls[call].callee) === mention;
          }
          case ExprKindTag.Unary:
            if (kind.op === UnOp.Not || kind.op === UnOp.Typeof || kind.op === UnOp.Void) return true;
            break;
          case ExprKindTag.Binary:
            switch (kind.op) {
              case BinOp.Instanceof: {
                const right = kind.right;
                return node === right;
              }
              case BinOp.EqEq:
              case BinOp.NotEq:
              case BinOp.EqEqEq:
              case BinOp.NotEqEq:
                return true;
              case BinOp.And:
              case BinOp.Comma: {
                const left = kind.left;
                if (node === left) return true;
                break matched;
              }
              case BinOp.Or:
              case BinOp.Nullish:
                break matched;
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

  isNamed(this: Pinned<ContentsScan>, name: SemaAtom, listed: BuiltinName | null): boolean {
    return listed !== null && isSame(this.request.atoms.bytes(name), textOfName(listed));
  }

  isNameOfWorker(this: Pinned<ContentsScan>, name: SemaAtom): boolean {
    return this.isNamed(name, workerBuiltins().nameOfConstructor);
  }

  findSymbolRead(this: Pinned<ContentsScan>, name: ExprId): SymbolId | null {
    const bound = this.request.bound;
    const binding = bound.binding(name);
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      if (bound.isEvaluatedIdent(name)) return symbol;
    }
    return null;
  }

  loadsModule(this: Pinned<ContentsScan>, site: usize | null, module: RuntimeModule): boolean {
    if (site === null) return false;
    const kind = this.request.analysis.importSites[site].kind;
    const evaluatesToModule =
      kind.kind === ImportSiteKindTag.Import ||
      kind.kind === ImportSiteKindTag.Require ||
      kind.kind === ImportSiteKindTag.ImportMetaRequire ||
      kind.kind === ImportSiteKindTag.GetBuiltinModule;
    const resolution = this.request.resolutions[site];
    return evaluatesToModule && resolution.kind === SiteResolutionKind.Constant && mayLoad(resolution, module);
  }

  requiresModule(this: Pinned<ContentsScan>, call: ExprId, module: RuntimeModule): boolean {
    "use inline";
    const { hir, analysis } = this.request;
    return hir.exprs[call].kind.kind === ExprKindTag.Call && this.loadsModule(analysis.importSiteOfCall(call), module);
  }

  holdsModule(this: Pinned<ContentsScan>, symbol: SymbolId, module: RuntimeModule): boolean {
    const { hir, bound, analysis } = this.request;
    const decls = bound.symbol(symbol).decls;
    let import_: ImportId | null;
    if (decls.length === 1 && (decls[0].kind === DeclKind.ImportNamespace || decls[0].kind === DeclKind.ImportDefault)) {
      const import2 = getValueOfDecl(decls[0]);
      import_ = import2;
    } else {
      const item = decls.length === 1 ? decls[0] : null;
      if (
        decls.length === 1 &&
        item !== null &&
        item.kind === DeclKind.ImportSpec &&
        hir.importSpecs[item.value].imported === KNOWN_default
      ) {
        const specifier = item.value;
        import_ = hir.importSpecs[specifier].import_;
      } else {
        import_ = null;
      }
    }
    if (import_ !== null) {
      const site = analysis.importSiteIndex({ kind: ImportSiteKindTag.Import, value: import_ });
      return this.loadsModule(site, module);
    }
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind === BindingInitializerKind.Expression) {
      const source = bindingInitializer.value;
      return this.requiresModule(fileInSkipTypeAssertions(hir, source), module);
    }
    return false;
  }

  namesModule(this: Pinned<ContentsScan>, expression: ExprId, module: RuntimeModule): boolean {
    const kind = this.request.hir.exprs[expression].kind;
    if (kind.kind === ExprKindTag.Call) return this.requiresModule(expression, module);
    if (kind.kind === ExprKindTag.Ident) {
      const symbol = this.findSymbolRead(expression);
      return symbol !== null && this.holdsModule(symbol, module);
    }
    return false;
  }

  findExportReadOffModule(this: Pinned<ContentsScan>, member: ExprId, module: RuntimeModule): SemaAtom | null {
    const hir = this.request.hir;
    const key = fileInMemberKey(hir, member);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (this.namesModule(fileInSkipTypeAssertions(hir, object), module)) return name;
    }
    return null;
  }

  findExportHeld(this: Pinned<ContentsScan>, symbol: SymbolId, module: RuntimeModule): SemaAtom | null {
    const { hir, bound, analysis } = this.request;
    const decls = bound.symbol(symbol).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (decls.length === 1 && item !== null && item.kind === DeclKind.ImportSpec) {
      const specifier = item.value;
      const specifier2 = hir.importSpecs[specifier];
      const site = analysis.importSiteIndex({ kind: ImportSiteKindTag.Import, value: specifier2.import_ });
      return this.loadsModule(site, module) ? specifier2.imported : null;
    }
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind === BindingInitializerKind.PatternProperty) {
      const { source, path } = bindingInitializer;
      if (path.length === 1) {
        const name = path.room[0];
        if (this.namesModule(fileInSkipTypeAssertions(hir, source), module)) return name;
      }
      return null;
    }
    if (bindingInitializer.kind === BindingInitializerKind.Expression) {
      const source = bindingInitializer.value;
      return this.findExportReadOffModule(fileInSkipTypeAssertions(hir, source), module);
    }
    return null;
  }

  findExportNamed(this: Pinned<ContentsScan>, expression: ExprId, module: RuntimeModule): SemaAtom | null {
    const kind = this.request.hir.exprs[expression].kind;
    if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) return this.findExportReadOffModule(expression, module);
    if (kind.kind === ExprKindTag.Ident) {
      const symbolRead = this.findSymbolRead(expression);
      if (symbolRead === null) return null;
      return this.findExportHeld(symbolRead, module);
    }
    return null;
  }

  holdsWorkerThreads(this: Pinned<ContentsScan>, symbol: SymbolId): boolean {
    "use inline";
    const threads = workerBuiltins().threads;
    return threads !== null && this.holdsModule(symbol, threads);
  }

  holdsNodeWorker(this: Pinned<ContentsScan>, symbol: SymbolId): boolean {
    "use inline";
    const threads = workerBuiltins().threads;
    const export_ = threads !== null ? this.findExportHeld(symbol, threads) : null;
    return export_ !== null && this.isNameOfWorker(export_);
  }

  namesWorkerThreads(this: Pinned<ContentsScan>, expression: ExprId): boolean {
    "use inline";
    const threads = workerBuiltins().threads;
    return threads !== null && this.namesModule(expression, threads);
  }

  isNodeWorker(this: Pinned<ContentsScan>, expression: ExprId): boolean {
    "use inline";
    const threads = workerBuiltins().threads;
    const export_ = threads !== null ? this.findExportNamed(expression, threads) : null;
    return export_ !== null && this.isNameOfWorker(export_);
  }

  readsOnlyNamedMembers(this: Pinned<ContentsScan>, mention: ExprId): boolean {
    const { hir, bound } = this.request;
    let node: ExprId = mention;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(node);
      switch (parentOfExpr.kind) {
        case ParentKind.Expr: {
          const parent = parentOfExpr.value;
          if (fileInTypeAssertionOperand(hir, parent) !== null) {
            node = parent;
            break;
          }
          const parentOfExprParent = parentOfExpr.value;
          const key = fileInMemberKey(hir, parentOfExprParent);
          if (key !== null && key[1].kind === MemberKeyKind.Name) {
            const object = key[0];
            const name = getValueOfMemberKey(key[1]);
            if (object === node && name !== KNOWN_default) return true;
          }
          return false;
        }
        case ParentKind.VarInit: {
          const declaration = parentOfExpr.value;
          return this.bindsOnlyNamedMembers(hir.varDecls[declaration].pat, mention);
        }
        case ParentKind.Stmt: {
          const statement = parentOfExpr.value;
          if (hir.stmts[statement].kind.kind === StmtKindTag.Expr) return true;
          return false;
        }
        default:
          return false;
      }
    }
  }

  isStableUnexportedName(this: Pinned<ContentsScan>, name: PatId): boolean {
    const { hir, bound } = this.request;
    const initializedBinding = bound.initializedBinding(name);
    if (initializedBinding.kind === BindingTag.Symbol) {
      const symbol = initializedBinding.value;
      return hir.pats[name].kind.kind === PatKindTag.Ident && bound.isStableBinding(symbol) && !isExported(hir, bound, symbol);
    }
    return false;
  }

  bindsOnlyNamedMembers(this: Pinned<ContentsScan>, pattern: PatId, mention: ExprId): boolean {
    const hir = this.request.hir;
    const kind = hir.pats[pattern].kind;
    switch (kind.kind) {
      case PatKindTag.Ident:
        return hir.exprs[mention].kind.kind === ExprKindTag.Call && this.isStableUnexportedName(pattern);
      case PatKindTag.Object: {
        const properties = kind.value;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        return allFrom(from, end, i => {
          const f = (property: PatPropId): boolean => {
            const bindingKey = fileInRuntimeBindingKey(hir, property);
            if (bindingKey.kind !== PropKeyKind.Name) return false;
            const name = bindingKey.value;
            const property2 = hir.patProps[property];
            const constructorEscapes =
              this.isNameOfWorker(name) && (exprIdIsSome(property2.default_) || !this.isStableUnexportedName(property2.value));
            return !property2.isRest && name !== KNOWN_default && !constructorEscapes;
          };
          return f(patPropIdFrom(i));
        });
      }
      case PatKindTag.Array:
      case PatKindTag.Missing:
        return false;
    }
  }
}

export const enum WorkerNameFormKind {
  AsWritten,
  FromOwnFolder,
  OwnFile,
  Resolved,
  EmbeddedFile,
}
export type WorkerNameForm =
  | { readonly kind: WorkerNameFormKind.AsWritten }
  | { readonly kind: WorkerNameFormKind.FromOwnFolder }
  | { readonly kind: WorkerNameFormKind.OwnFile }
  | { readonly kind: WorkerNameFormKind.Resolved; readonly value: ResolvedForm }
  | { readonly kind: WorkerNameFormKind.EmbeddedFile; readonly value: u32 };

export class WorkerStart implements Value {
  constructor(
    public at: ExprId,
    readonly nameNode: ExprId,
    readonly name: ImportSpecifier,
    readonly form: WorkerNameForm,
    readonly place: PlaceOfName,
    readonly isOnTrust: boolean,
  ) {}

  equals(this: Pinned<WorkerStart>, workerStart: Pinned<WorkerStart>): boolean {
    return (
      this.at === workerStart.at &&
      this.nameNode === workerStart.nameNode &&
      equalsImportSpecifier(this.name, workerStart.name) &&
      equalsWorkerNameForm(this.form, workerStart.form) &&
      this.place === workerStart.place &&
      this.isOnTrust === workerStart.isOnTrust
    );
  }
}

export const enum PlaceOfName {
  Constructor,
  Preload,
  Elsewhere,
}

class WorkerBuiltins implements Value {
  constructor(
    readonly constructor_: BuiltinId | null,
    public nameOfConstructor: BuiltinName | null,
    readonly urlConstructor: BuiltinId | null,
    readonly ownUrl: BuiltinId | null,
    readonly nameOfOwnUrl: BuiltinName | null,
    readonly threads: RuntimeModule | null,
    readonly encoders: [[BuiltinId | null, (a: Bytes) => Pinned<Buf> | null], [BuiltinId | null, (a: Bytes) => Pinned<Buf> | null]],
    readonly blobConstructor: BuiltinId | null,
    readonly objectUrlMaker: BuiltinId | null,
    readonly rawTextMaker: BuiltinId | null,
    readonly paths: RuntimeModule | null,
    readonly urls: RuntimeModule | null,
  ) {}
}

export function workerBuiltins(): Pinned<WorkerBuiltins> {
  if (FOUND[0] === null) {
    const turn = beginOnce(addressOfElement(FOUND, 0));
    try {
      if (FOUND[0] === null) {
        FOUND[0] = null;
        const nameOfConstructor = findName(letters("Worker"));
        const nameOfOwnUrl = findName(letters("url"));
        const global = (name: BuiltinName | null): BuiltinId | null => (name !== null ? aotBuiltinTableGlobal(name) : null);
        const ownUrl = nameOfOwnUrl !== null ? ownMember(BuiltinId.ImportMeta, nameOfOwnUrl) : null;
        const findGlobal = (name: Bytes): BuiltinId | null => {
          const id = global(findName(name));
          return id !== null ? canonicalId(id) : null;
        };
        const urlConstructor = findGlobal(letters("URL"));
        const name = findName(letters("createObjectURL"));
        const objectUrlMaker = urlConstructor !== null && name !== null ? ownMember(urlConstructor, name) : null;
        const holder = findGlobal(letters("String"));
        const builtinName = findName(letters("raw"));
        const rawTextMaker = holder !== null && builtinName !== null ? ownMember(holder, builtinName) : null;
        const id = global(nameOfConstructor);
        const constructor_ = id !== null ? canonicalId(id) : null;
        const builtinId = ownUrl !== null ? canonicalId(ownUrl) : null;
        const threads = moduleBySpecifier(letters("node:worker_threads"));
        const bytes: [Bytes, (a: Bytes) => Pinned<Buf> | null] = ENCODERS[0];
        const global2 = findGlobal(bytes[0]);
        const x = bytes[1];
        const bytes2: [Bytes, (a: Bytes) => Pinned<Buf> | null] = ENCODERS[1];
        const global3 = findGlobal(bytes2[0]);
        const x2 = bytes2[1];
        FOUND[0] = pinned(
          new WorkerBuiltins(
            constructor_,
            nameOfConstructor,
            urlConstructor,
            /* ownUrl */ builtinId,
            nameOfOwnUrl,
            threads,
            /* encoders */ [
              [global2, x],
              [global3, x2],
            ],
            /* blobConstructor */ findGlobal(letters("Blob")),
            objectUrlMaker !== null ? canonicalId(objectUrlMaker) : null,
            rawTextMaker !== null ? canonicalId(rawTextMaker) : null,
            /* paths */ moduleBySpecifier(letters("node:path")),
            /* urls */ moduleBySpecifier(letters("node:url")),
          ),
        );
      }
    } finally {
      endOnce(turn);
    }
  }
  return FOUND[0]!;
}

const FOUND: Lasting<(Pinned<WorkerBuiltins> | null)[]> = only<Pinned<WorkerBuiltins> | null>(null);

export const enum Constructor {
  Worker,
  Url,
}

function mayLoad(resolution: SiteResolution, module: RuntimeModule): boolean {
  const isModule = (id: HostModuleId | null): boolean => (id !== null ? runtimeModuleFromRegistryId(id) : null) === module;
  const isCandidate = (candidate: ComputedCandidate): boolean => {
    if (candidate.kind === ComputedCandidateKind.File) {
      const file = candidate.value;
      return isModule(file.hostModule);
    }
    return isModule(candidate.value);
  };
  switch (resolution.kind) {
    case SiteResolutionKind.Constant: {
      const x = resolution.value;
      switch (x.kind) {
        case CodeResolutionKind.File: {
          const file = x.value;
          return isModule(file.hostModule);
        }
        case CodeResolutionKind.HostModule:
          return isModule(x.value);
        case CodeResolutionKind.External:
          if (x.what === ExternalKind.HostValue) {
            const specifier = x.specifier;
            const listed = specifierOf(module);
            if (isSame(specifier, listed)) return true;
            const rest = stripPrefix(listed, "node:");
            return rest !== null && isSame(rest, specifier);
          }
          return false;
        case CodeResolutionKind.Erased:
        case CodeResolutionKind.NotFound:
          return false;
      }
      unreachable();
    }
    case SiteResolutionKind.Computed:
      if (resolution.value.kind === ComputedResolutionKind.Candidates) {
        const candidates = resolution.value.candidates;
        return candidates.some(x => isCandidate(x));
      }
      if (resolution.value.kind === ComputedResolutionKind.All) {
        const hostModules = resolution.value.hostModules;
        return hostModules.some(x => isCandidate(x));
      }
      unreachable();
  }
}

function isConditionOrUnused(hir: Pinned<FileInInArena>, node: ExprId, statement: StmtId): boolean {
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

function loadsRuntimeModule(resolution: SiteResolution): boolean {
  switch (resolution.kind) {
    case SiteResolutionKind.Constant: {
      if (resolution.value.kind === CodeResolutionKind.File) {
        const file = resolution.value.value;
        return file.hostModule !== null;
      }
      const resolution2 = resolution.value;
      if (
        resolution2.kind === CodeResolutionKind.HostModule ||
        (resolution2.kind === CodeResolutionKind.External && resolution2.what === ExternalKind.HostValue)
      )
        return true;
      return false;
    }
    case SiteResolutionKind.Computed:
      return false;
  }
}

function makesAnotherValue(kind: ExprKind): boolean {
  "use inline";
  if (
    (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) ||
    kind.kind === ExprKindTag.Template ||
    kind.kind === ExprKindTag.Dot ||
    kind.kind === ExprKindTag.Index
  )
    return true;
  return false;
}

function beginsWithScheme(text: Bytes): boolean {
  const end = indexOfCharUsize(text, ch(":"));
  if (end === null) return false;
  const isOfScheme = (byte: u8): boolean => isAsciiAlphanumeric(byte) || byte === 43 || byte === 45 || byte === 46;
  return isAsciiLetter(text[0]) && allFrom(0, end, i => isOfScheme(text[i]));
}

/** Returns the path that a relative URL names. The run time drops the query and the fragment. */
function decodeRelativeUrl(url: Bytes): Pinned<Buf> | null {
  const end = indexOfAny(url, letters("?#")) ?? url.length;
  let rest = url.subarray(0, end);
  const path = pinned(new Buf(rest.length));
  for (;;) {
    if (rest.length < 1) break;
    const byte = rest[0];
    const following = rest.subarray(1);
    rest = following;
    if (byte !== ch("%")) {
      path.push(byte);
      continue;
    }
    if (rest.length < 2) return null;
    const high = rest[0];
    const low = rest[1];
    const following2 = rest.subarray(2);
    const digit = (digit2: u8): u32 | null => toDigit(digit2, 16);
    const highDigit = digit(high);
    if (highDigit === null) return null;
    const imul = Math.imul(highDigit, 16) >>> 0;
    const lowDigit = digit(low);
    if (lowDigit === null) return null;
    const decoded = (imul + lowDigit) & 255;
    let holds: boolean;
    switch (decoded) {
      case 47:
      case 92:
      case 37:
      case 63:
      case 35:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds || isAsciiControl(decoded)) return null;
    path.push(decoded);
    rest = following2;
  }
  return isPlainRelativePath(path.bytes()) ? path : null;
}

function isPlainRelativePath(text: Bytes): boolean {
  if (!(text.length > 0 && text.length > 0)) return false;
  const first = text[0];
  const last = text[text.length - 1];
  return (
    first !== ch("/") &&
    first !== ch(" ") &&
    last !== ch(" ") &&
    indexOfAny(text, letters("%?#\\")) === null &&
    !text.some(x => isAsciiControl(x)) &&
    !beginsWithScheme(text)
  );
}

export function isUrlWithCode(text: Bytes): boolean {
  const written = stripPrefix(text, "data:");
  if (written === null) return false;
  const comma = indexOfCharUsize(written, ch(","));
  if (comma === null) return false;
  if (comma + 1 === written.length) return false;
  const parameters = indexOfCharUsize(written.subarray(0, comma), ch(";"));
  const mediaType = pinned(mappedBytes(written.subarray(0, parameters ?? comma), lower));
  return contains(mediaType.bytes(), letters("script")) || endsWithText(mediaType.bytes(), "jsx") || endsWithText(mediaType.bytes(), "tsx");
}

export function isAbsolute(path: Bytes): boolean {
  return startsWithText(path, "/") || (path.length >= 3 && path[1] === ch(":") && path[2] === ch("/") && isAsciiLetter(path[0]));
}

export function withForwardSlashes(path: Pinned<Buf>): Buf {
  "use inline";
  replaceCharInPlace(path.bytes(), ch("\\"), ch("/"));
  return path.moved();
}

export function writeFileUrl(path: Bytes): Pinned<Buf> | null {
  if (!isAbsolute(path)) return null;
  const url = pinned(Buf.ofText("file://"));
  if (!startsWithText(path, "/")) url.push(ch("/"));
  for (const byte of path) {
    let isWrittenAsItIs = isAsciiGraphic(byte);
    if (isWrittenAsItIs) {
      let holds: boolean;
      switch (byte) {
        case 34:
        case 35:
        case 37:
        case 60:
        case 62:
        case 63:
        case 96:
        case 123:
        case 125:
        case 92:
        case 91:
        case 93:
        case 94:
        case 124:
        case 126:
          holds = true;
          break;
        default:
          holds = false;
      }
      isWrittenAsItIs = !holds;
    }
    if (isWrittenAsItIs) {
      url.push(byte);
    } else {
      url.push(ch("%"));
      const all = hexByteLower(byte);
      url.pushAll(upper(all[0]), upper(all[1]));
    }
  }
  return url;
}

export function readFileUrl(url: Bytes): Pinned<Buf> | null {
  const written = stripPrefix(url, "file://");
  if (written === null) return null;
  if (!startsWithText(written, "/") || indexOfAny(written, letters("?#")) !== null) return null;
  const path = pinned(new Buf(written.length));
  let rest = written;
  for (;;) {
    if (rest.length < 1) break;
    const byte = rest[0];
    const following = rest.subarray(1);
    rest = following;
    if (byte !== ch("%")) {
      path.push(byte);
      continue;
    }
    if (rest.length < 2) return null;
    const high = rest[0];
    const low = rest[1];
    const following2 = rest.subarray(2);
    const digit = (digit2: u8): u32 | null => toDigit(digit2, 16);
    const highDigit = digit(high);
    if (highDigit === null) return null;
    const imul = Math.imul(highDigit, 16) >>> 0;
    const lowDigit = digit(low);
    if (lowDigit === null) return null;
    path.push((imul + lowDigit) & 255);
    rest = following2;
  }
  if (isAbsolute(path.room.subarray(1, path.length))) return path.splitOff(1);
  return path;
}

export function resolvePaths(parts: Lasting<Pinned<Buf>[]>): Pinned<Buf> | null {
  const first = lastPositionFrom(0, parts.length, i => isAbsolute(parts[i].bytes()));
  if (first === null) return null;
  const rootLength = startsWithText(parts[first].bytes(), "/") ? 1 : 3;
  const segments = pinned(new Vec<Bytes>());
  const count = parts.length - first;
  for (let index = 0; index < count; index++) {
    const part = parts[first + index];
    if (containsChar(part.bytes(), ch("\\")) || containsChar(part.bytes(), 0)) return null;
    const iterator = split(part.room.subarray(index === 0 ? rootLength : 0, part.length), letters("/"));
    for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
      if (!(segment.length === 0 || (segment.length === 1 && segment[0] === ch(".")))) {
        if (isText(segment, "..")) {
          if (segments.length > 0) segments.pop();
        } else {
          segments.push(segment);
        }
      }
    }
  }
  const resolved = pinned(Buf.of(parts[first].room.subarray(0, rootLength)));
  const all = pinned(new Buf());
  let isFirst = true;
  for (const segment of segments.all()) {
    if (!isFirst) all.push(ch("/"));
    isFirst = false;
    all.add(segment);
  }
  resolved.add(all.bytes());
  return resolved;
}

export function withSeparatorsOfProgram(directory: Bytes): Buf {
  if (directory.length >= 3 && directory[1] === ch(":") && directory[2] === ch("\\")) {
    const drive = directory[0];
    if (isAsciiLetter(drive)) return withForwardSlashes(Buf.of(directory));
  }
  return Buf.of(directory);
}

function findWayFromRootDirectory(root: Bytes, levelsAboveRoot: usize, named: Bytes): Pinned<Buf> | null {
  const belowRoot = stripPrefixBytes(named, root);
  if (belowRoot !== null) {
    const segments = split(belowRoot, letters("/"));
    const all = pinned(new Vec<Bytes>());
    for (let it = segments.iteratorNext(); it !== null; it = segments.iteratorNext()) all.push(isText(it, "_.._") ? letters("..") : it);
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const item of all.all()) {
      if (!isFirst) buf.push(ch("/"));
      isFirst = false;
      buf.add(item);
    }
    return buf;
  }
  const pathAboveRoot = readPathAboveRoot(root, levelsAboveRoot, named);
  if (pathAboveRoot === null) return null;
  const [level, below] = pathAboveRoot;
  const buffer = pinned(repeat(letters("../"), level));
  return concat(buffer.bytes(), below);
}

export function findWayNamedAsInExecutable(paths: PathOptions, levelsAboveRoot: usize, name: Bytes): Pinned<Buf> | null {
  const root = pinned(withForwardSlashes(paths.modulePrefix.clone()));
  const find = (name: Bytes): Pinned<Buf> | null => findWayFromRootDirectory(root.bytes(), levelsAboveRoot, name);
  if (startsWithText(name, "file:")) {
    const fileUrl = readFileUrl(name);
    if (fileUrl === null) return null;
    return find(fileUrl.bytes());
  }
  return find(name);
}

export function countHighestLevelOnWay(way: Bytes): usize {
  let level: int = 0;
  let highest: int = 0;
  const iterator = split(way, letters("/"));
  for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
    if (!(segment.length === 0 || (segment.length === 1 && segment[0] === ch(".")))) {
      if (isText(segment, "..")) level++;
      else level--;
    }
    highest = Math.max(highest, level);
  }
  return usizeOfInt(highest);
}

export function findFileOnWay(paths: PathOptions, way: Pinned<Buf>): Pinned<Buf> | null {
  "use inline";
  return resolvePaths([withSeparatorsOfProgram(paths.rootDirectory.bytes()), way]);
}

export function findFileNamedAsInExecutable(paths: PathOptions, levelsAboveRoot: usize, name: Bytes): Pinned<Buf> | null {
  "use inline";
  const way = findWayNamedAsInExecutable(paths, levelsAboveRoot, name);
  if (way === null) return null;
  return findFileOnWay(paths, way);
}

export function sourcePathOf(path: Bytes): Buf {
  const native = toNative(driverHostToNative(path));
  const buf: Pinned<Buf> = native.kind === CowKind.Borrowed ? Buf.of(native.value) : native.value;
  return buf.moved();
}
