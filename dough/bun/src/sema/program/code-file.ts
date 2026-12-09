"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { DynCodeHostAsHost } from "../../ahead.ts";
import { vecExprFlagsDefault } from "../../common/answers.ts";
import { type Cow, cowDefault_739, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { alloc2, allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import type { DynAny } from "../../model/core/any.ts";
import type { Interner, SemaAtom } from "../atom.ts";
import { BindOptions, type BoundInInArena } from "../bind/index.ts";
import { RuntimeBindOptions } from "../bind/runtime.ts";
import { keepOnlyCommentsBesideTypesAnd } from "../erasure/type-ranges.ts";
import { type AnalyzedAgainFrom, type FileAnalysis, FileInputs, analyzeFile, analyzeFileAgain } from "../file-analysis.ts";
import { ConstantKind } from "../fold.ts";
import type { FoldInputs } from "../fold/define-trie.ts";
import { type StoredByMocks, StoredByMocksKind } from "../fold/inputs.ts";
import {
  type CaseId,
  type EnumMemberId,
  type ExportSpecId,
  type ExprId,
  ExprKindTag,
  FileKind,
  IMPORT_META,
  type ImportSpecId,
  type ImportedConstant,
  type ImportedFileChanger,
  ImportedRequire,
  type MemberId,
  type ModifierId,
  type NameId,
  type ParamId,
  type PatElemId,
  type PatId,
  type PatPropId,
  type PropId,
  ResolutionMode,
  type TextOfDataFile,
  type TextOfOtherFile,
  type TupleElemId,
  type TypeNodeId,
  type TypeParamId,
  type VarDeclId,
  arenaFewFromIterIn,
  exprIdCmp,
  startInsideParentheses,
} from "../hir.ts";
import type { HostValue } from "../hir-from-data.ts";
import { fileInDeclaresBesideCode, fileInOnlyDeclares } from "../hir/runtime-syntax.ts";
import { MockWordsInText } from "../import-sites/call-sites.ts";
import { AutomaticJsx, type JsxMode, JsxModeKind } from "../import-sites/jsx.ts";
import { findExportedRequires } from "../import-sites/made-requires.ts";
import { DeclaredModuleType, ModuleFormat } from "../module-format.ts";
import { findFormatBySyntax } from "../module-format/decide.ts";
import {
  FileInInArena,
  type Node,
  type NodeData,
  NodeDataKind,
  caseIdToNode,
  enumMemberIdToNode,
  exportSpecIdToNode,
  importSpecIdToNode,
  memberIdToNode,
  modifierIdToNode,
  nameIdToNode,
  nodeWith,
  paramIdToNode,
  patElemIdToNode,
  patIdToNode,
  patPropIdToNode,
  propIdToNode,
  tupleElemIdToNode,
  typeNodeIdToNode,
  typeParamIdToNode,
  varDeclIdToNode,
} from "../node.ts";
import { Files, Parse, renamePrivateNamesWith, sliceIn } from "../program.ts";
import { summarizeRequests } from "./code-barrels.ts";
import { type LoadedCode, resolveCodeImports } from "./code-imports.ts";
import { Analyzed, type CodeLoadContext, type CodeTarget, LoadKey, ParsedCodeFile } from "./code-load.ts";
import { ModuleDetection, ParseOptions, basename, formatByExtension, isJavascriptFile } from "../resolve.ts";
import { CodeImportForm, CodeImportKind, CodeRequest, type CodeResolution, CodeResolutionKind } from "../resolve/code.ts";
import {
  CodeParseRequest,
  EarlyTransformRequest,
  HostResolutionKind,
  MacroRequest,
  TransformRequest,
  TreeChange,
} from "../resolve/code-host.ts";
import { JsxRuntime, type JsxSettings, type TranspileSettings, resolverTranspileSettingsAs } from "../resolve/code/config.ts";
import { resolverDeclaredSideEffects, resolverEnclosingPackage, resolverIsInAotPackage } from "../resolve/code/manifest.ts";
import {
  resolverDeclaredModuleType,
  resolverIsPackageTypeModule,
  resolverModuleTypeWhereImported,
  resolverResolveCode,
} from "../resolve/code/search.ts";

class AcceptedTree implements Value {
  constructor(
    readonly hir: Inline<Pinned<FileInInArena>>,
    public text: Cow<Bytes, Pinned<Buf>>,
    readonly hostValues: Lasting<[ExprId, HostValue][]>,
    public payload: DynAny | null,
    readonly request: Pinned<CodeParseRequest>,
  ) {}

  replaceAfterStackOverflow(this: Pinned<AcceptedTree>, context: Pinned<CodeLoadContext>): void {
    const { host, atoms } = context;
    const old = this.hir.text;
    this.hir.text = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
    const result = host.parseCode(this.request, NOTHING, atoms);
    this.hir.become(
      new FileInInArena(
        result.hir.exprs,
        result.hir.stmts,
        result.hir.types,
        result.hir.fns,
        result.hir.members,
        result.hir.kind,
        result.hir.isJs,
        result.hir.isFlow,
        result.hir.checkDirective,
        result.hir.isForcedModule,
        result.hir.isScriptForProject,
        result.hir.isScriptWithCode,
        result.hir.runsBesideLoader,
        result.hir.unknownImportsOfTexts,
        result.hir.importedRequires,
        result.hir.placesOfImportedRequires,
        result.hir.importedConstants,
        result.hir.textsOfDataFiles,
        result.hir.importedFileChangers,
        result.hir.textsOfOtherFiles,
        result.hir.exportsThatOthersTouch,
        result.hir.textsWrittenByLoader,
        result.hir.functionsWrittenByLoader,
        result.hir.replacedEvaluations,
        result.hir.knownEvaluations,
        result.hir.settledEvals,
        result.hir.copiedFactories,
        this.hir.hasModuleSyntax,
        /* hasErrors */ true,
        /* ranOutOfStack */ true,
        result.hir.decorators,
        result.hir.legacyDecorators,
        result.hir.mayBindAParameterTwice,
        result.hir.rareSyntax,
        result.hir.diagnostics,
        /* hasParseDiagnostics */ true,
        result.hir.syntaxErrors,
        result.hir.errorPos,
        this.hir.sourceLen,
        /* text */ old,
        result.hir.body,
        result.hir.references,
        result.hir.commentDirectives,
        result.hir.ignoreComments,
        result.hir.comments,
        result.hir.mentioned,
        result.hir.withBodies,
        result.hir.detachedSemicolons,
        result.hir.bodyStarts,
        result.hir.afterSkipped,
        result.hir.modifiersOfParams,
        result.hir.modifiersOfStmts,
        result.hir.modifiersOfProps,
        result.hir.unclosedLiterals,
        result.hir.strayDecorators,
        result.hir.specifierUses,
        result.hir.deferredImportCalls,
        result.hir.importCallTypeArgs,
        result.hir.importAttributes,
        result.hir.specifierExpressions,
        result.hir.exportsFromExpressions,
        result.hir.parens,
        result.hir.nonNullEnds,
        result.hir.farNames,
        result.hir.taggedTemplates,
        result.hir.jsxExpressions,
        result.hir.jsxPragmas.copy(),
        result.hir.jsdocComments,
        result.hir.jsdocAsterisks,
        result.hir.jsdocHosts,
        result.hir.jsdocTypes,
        result.hir.jsdocModifiers,
        result.hir.jsdocMemberComments,
        result.hir.jsdocParamErrors,
        result.hir.functionsWithParamTags,
        result.hir.unmatchedAugmentsTags,
        result.hir.ids,
        result.hir.numbers,
        result.hir.pats,
        result.hir.patProps,
        result.hir.patElems,
        result.hir.params,
        result.hir.typeParams,
        result.hir.classes,
        result.hir.interfaces,
        result.hir.aliases,
        result.hir.enums,
        result.hir.enumMembers,
        result.hir.modules,
        result.hir.props,
        result.hir.varDecls,
        result.hir.calls,
        result.hir.cases,
        result.hir.jsx,
        result.hir.imports,
        result.hir.importSpecs,
        result.hir.importEquals,
        result.hir.exports,
        result.hir.exportSpecs,
        result.hir.tupleElems,
        result.hir.mapped,
        result.hir.modifiers,
        result.hir.names,
        result.hir.bases.slice(),
        result.hir.lazy.moved(),
        result.hir.keywordIdentifierPositions,
        result.hir.exprFlags,
        result.hir.templateParts,
        result.hir.templatePartStarts,
        result.hir.jsxAttributeTexts,
        result.hir.exportStarAttributes,
        result.hir.bigintNames,
        result.hir.isStrict,
        result.hir.isStrictBySyntax,
      ),
    );
  }
}

export class LoadInputs implements Value {
  constructor(
    readonly storedByMocks: StoredByMocks,
    public isOnlyImported: boolean,
    readonly importedRequires: Lasting<ImportedRequire[]>,
    readonly importedConstants: Lasting<ImportedConstant[]>,
    readonly textsOfDataFiles: Lasting<TextOfDataFile[]>,
    readonly importedFileChangers: Lasting<ImportedFileChanger[]>,
    readonly textsOfOtherFiles: Lasting<TextOfOtherFile[]>,
    readonly exportsThatOthersTouch: Lasting<SemaAtom[]>,
  ) {}
}

export function loadCodeFile(
  context: Pinned<CodeLoadContext>,
  target: CodeTarget,
  text: Cow<Bytes, Pinned<Buf>>,
  inputs: Pinned<LoadInputs>,
): ParsedCodeFile {
  const { resolver, options, atoms } = context;
  const { storedByMocks, isOnlyImported } = inputs;
  const key = target.key;
  const path = key.path;
  const specifiesEsm = Files.specifiesEsm(resolver, options, path, false);
  const isJavascript = isJavascriptFile(new DynCodeHostAsHost(context.host), path);
  const settings = resolverTranspileSettingsAs(resolver, path, () => isJavascript);
  const tree = pinned(acceptTree(context, key, settings, isJavascript, isOnlyImported, text));
  writeWhatOtherFilesSay(tree.hir, inputs);
  tree.hir.runsBesideLoader = context.host.hasLoaderAtRunTime();
  const writtenModuleDetection = tree.request.options.writtenModuleDetection;
  let isScriptForProject: boolean;
  switch (writtenModuleDetection) {
    case ModuleDetection.Force:
      isScriptForProject = false;
      break;
    case ModuleDetection.Legacy:
      isScriptForProject = true;
      break;
    default:
      isScriptForProject = !specifiesEsm && formatByExtension(path) === ResolutionMode.None;
      break;
  }
  if (!(isScriptForProject && fileInOnlyDeclares(tree.hir))) {
    const options = tree.request.options;
    let importsJsxFactory: boolean = options.writtenModuleDetection === ModuleDetection.Auto && options.jsxImportsItsFactory;
    if (importsJsxFactory) {
      importsJsxFactory = tree.hir.exprs.some(x => {
        return x.kind.kind === ExprKindTag.Jsx;
      });
    }
    const wasScript = isScriptForProject && !tree.hir.hasModuleSyntax && !importsJsxFactory;
    markAsModule(tree.hir);
    tree.hir.isScriptForProject = wasScript && tree.hir.isForcedModule;
    tree.hir.isScriptWithCode = tree.hir.isScriptForProject && fileInDeclaresBesideCode(tree.hir);
  }
  if (cowDeref_U8s(tree.hir.text).length === 0 && tree.hir.sourceLen === cowDeref_U8s(tree.text).length) {
    const old = tree.text;
    tree.text = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
    tree.hir.text = old;
  }
  const [bound, analyzed]: [Pinned<BoundInInArena>, Pinned<Analyzed>] = analyze(context, key, settings, storedByMocks, tree);
  if (!tree.request.options.keepsComments) {
    const words = MockWordsInText.of(cowDeref_U8s(tree.hir.text));
    const isReadLater = (comment: Bytes): boolean => words.mayBeSpelledIn(comment);
    keepOnlyCommentsBesideTypesAnd(tree.hir, isReadLater);
  }
  renamePrivateNamesWith(tree.hir, bound, atoms, path, (reference, given) => bound.runtime.privateClass(reference));
  const parse = new Parse(tree.hir, bound, false);
  return resolveAnalyzedFile(context, key, parse, analyzed, specifiesEsm, tree.payload);
}

function writeWhatOtherFilesSay(hir: Pinned<FileInInArena>, inputs: Pinned<LoadInputs>): void {
  hir.importedRequires = arenaFewFromIterIn(inputs.importedRequires);
  const places =
    inputs.importedRequires.length === 0 ? pinned(new Vec<u32>()) : pinned(ImportedRequire.hashByNames(inputs.importedRequires));
  hir.placesOfImportedRequires = arenaFewFromIterIn(vecOf(places.all()).all());
  hir.importedConstants = arenaFewFromIterIn(inputs.importedConstants);
  hir.textsOfDataFiles = arenaFewFromIterIn(inputs.textsOfDataFiles);
  hir.importedFileChangers = arenaFewFromIterIn(inputs.importedFileChangers);
  hir.textsOfOtherFiles = arenaFewFromIterIn(inputs.textsOfOtherFiles);
  hir.exportsThatOthersTouch = arenaFewFromIterIn(inputs.exportsThatOthersTouch);
}

function learnsUnknownImportOfTexts(hir: Pinned<FileInInArena>, constants: Lasting<ImportedConstant[]>): boolean {
  const lacking = hir.unknownImportsOfTexts;
  let left = constants;
  let found: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const it = left2[0];
    if (it.value.kind === ConstantKind.BigInt) continue;
    const name = it.name;
    if ((lacking !== null ? lacking.all() : []).some(other => other.equals(name))) {
      found = true;
      break;
    }
  }
  return found;
}

function foldInputsOf(context: Pinned<CodeLoadContext>, storedByMocks: StoredByMocks): Pinned<FoldInputs> {
  if (storedByMocks.kind === StoredByMocksKind.Nothing) return context.inputs.fold;
  return alloc2<Pinned<FoldInputs>>(context.inputs.fold.forFileStoredByMocks(storedByMocks));
}

function resolveAnalyzedFile(
  context: Pinned<CodeLoadContext>,
  key: LoadKey,
  parse: Parse,
  analyzed: Pinned<Analyzed>,
  specifiesEsm: boolean,
  payload: DynAny | null,
): ParsedCodeFile {
  "use inline";
  const code = pinned(resolveCodeImports(context, key, parse.hir, parse.bound, analyzed));
  return summarizeResolvedFile(context, key, parse, code, specifiesEsm, payload);
}

function summarizeResolvedFile(
  context: Pinned<CodeLoadContext>,
  key: LoadKey,
  parse: Parse,
  code: Pinned<LoadedCode>,
  specifiesEsm: boolean,
  payload: DynAny | null,
): ParsedCodeFile {
  "use noinline";
  const { hir, bound } = parse;
  if (!isFinishedLater(code.analyzed.analysis)) {
    const ref = new Ref<DynAny | null>(payload);
    code.addImplied(context, key, hir, bound, ref);
    payload = ref.value;
  }
  code.requests.become(summarizeRequests(context, key, hir, bound, code));
  const decisions = code.analyzed.analysis.decisions;
  code.exportedRequires.become(findExportedRequires(hir, bound, decisions));
  return new ParsedCodeFile(parse, specifiesEsm, code, payload);
}

export function isFinishedLater(analysis: Pinned<FileAnalysis>): boolean {
  "use inline";
  return analysis.moduleFormat === ModuleFormat.Esm && analysis.importedNames.length !== 0;
}

export function finishCodeFile(context: Pinned<CodeLoadContext>, target: CodeTarget, loaded: Pinned<ParsedCodeFile>): boolean {
  const key = target.key;
  const { hir, bound } = loaded.parse;
  const code = loaded.code;
  const targetCount = code.targets.length;
  const ref = new Ref<DynAny | null>(loaded.payload);
  code.addImplied(context, key, hir, bound, ref);
  loaded.payload = ref.value;
  if (code.targets.length === targetCount) return false;
  code.requests.become(summarizeRequests(context, key, hir, bound, code));
  return true;
}

export function analyzeCodeFileAgain(
  context: Pinned<CodeLoadContext>,
  target: CodeTarget,
  loaded: Pinned<ParsedCodeFile>,
  inputs: Pinned<LoadInputs>,
  from: AnalyzedAgainFrom,
): Pinned<ParsedCodeFile> | null {
  const key = target.key;
  const { parse, specifiesEsm } = loaded;
  let code = loaded.code;
  const payload = loaded.payload;
  if (learnsUnknownImportOfTexts(parse.hir, inputs.importedConstants)) return null;
  writeWhatOtherFilesSay(parse.hir, inputs);
  parse.hir.runsBesideLoader = context.host.hasLoaderAtRunTime();
  const previous = code.analyzed;
  const file = pinned(
    new FileInputs(
      previous.declaredModuleType,
      previous.importMetaMain,
      context.host.isLibraryFile(key.path),
      previous.hostValues,
      previous.jsxMode,
      /* ownName */ allocSliceCopy2(basename(key.path)),
    ),
  );
  const fileAgain = analyzeFileAgain(
    parse.hir,
    parse.bound,
    foldInputsOf(context, inputs.storedByMocks),
    file,
    previous.analysis,
    from,
    context.atoms,
  );
  if (fileAgain === null) return null;
  const { analysis, hasSameImportSites } = fileAgain;
  code.analyzed.analysis = analysis;
  if (hasSameImportSites) code.forgetImplied();
  else code = resolveCodeImports(context, key, parse.hir, parse.bound, code.analyzed.moved());
  return summarizeResolvedFile(context, key, parse, code, specifiesEsm, payload);
}

function parseOptionsOf(
  context: Pinned<CodeLoadContext>,
  path: Bytes,
  settings: Pinned<TranspileSettings>,
  isJavascript: boolean,
): ParseOptions {
  const project = context.projects.governingCode(context, path);
  const options = (project ?? context.options).forParsing();
  return new ParseOptions(
    !isJavascript && (settings.experimentalDecorators || settings.emitsDecoratorMetadata),
    ModuleDetection.Force,
    options.writtenModuleDetection,
    options.jsxImportsItsFactory,
    options.keepsLibraryText,
    options.keepsComments,
    options.readsAsBunRun,
    new BindOptions(options.bind.emitStandardClassFields, /* beforeEs2020 */ false, /* beforeEs2017 */ false, options.bind.runtime),
  );
}

function acceptTree(
  context: Pinned<CodeLoadContext>,
  key: LoadKey,
  settings: Pinned<TranspileSettings>,
  isJavascript: boolean,
  isOnlyImported: boolean,
  text: Cow<Bytes, Pinned<Buf>>,
): AcceptedTree {
  const { host, atoms } = context;
  const path = key.path;
  const request = pinned(
    new CodeParseRequest(
      path,
      key.loader,
      parseOptionsOf(context, path, settings, isJavascript),
      /* readsJsdoc */ isJavascript,
      settings,
      declaredModuleTypeOf(context, path, isOnlyImported),
    ),
  );
  const code = host.parseCode(request, cowDeref_U8s(text), atoms);
  const hir = code.hir;
  const hostValues = code.hostValues;
  const payload = code.payload;
  return new AcceptedTree(hir.moved(), text, hostValues, payload, request);
}

function declaredModuleTypeOf(context: Pinned<CodeLoadContext>, path: Bytes, isOnlyImported: boolean): DeclaredModuleType {
  "use inline";
  if (context.host.isPluginSource(path)) return DeclaredModuleType.Unknown;
  if (isOnlyImported) return resolverModuleTypeWhereImported(context.resolver, path);
  return resolverDeclaredModuleType(context.resolver, path);
}

function markAsModule(hir: Pinned<FileInInArena>): void {
  if (!hir.hasModuleSyntax && hir.kind !== FileKind.Declaration) {
    let hasImportMeta: boolean = (hir.rareSyntax & IMPORT_META) !== 0;
    if (hasImportMeta) {
      hasImportMeta = hir.exprs.some(x => {
        return x.kind.kind === ExprKindTag.ImportMeta;
      });
    }
    hir.hasModuleSyntax = true;
    hir.isForcedModule = !hasImportMeta;
  }
}

export function byteRangeOfNode(hir: Pinned<FileInInArena>, node: NodeData): [u32, u32] {
  let handle: Node;
  switch (node.kind) {
    case NodeDataKind.None:
    case NodeDataKind.File:
      return [0, 0];
    case NodeDataKind.Expr: {
      const id = node.value;
      return [startInsideParentheses(hir, id), hir.exprs[id].end];
    }
    case NodeDataKind.Stmt: {
      const id = node.value;
      return [hir.stmts[id].start, hir.stmts[id].loc.end];
    }
    case NodeDataKind.Paren: {
      const id = node.value;
      const [, start, end] = hir.parens[id];
      return [start, end];
    }
    case NodeDataKind.Part: {
      const { first: part, second: owner } = node;
      handle = nodeWith(owner, part);
      break;
    }
    case NodeDataKind.Type: {
      const id = node.value;
      handle = hir.node<TypeNodeId>(id, typeNodeIdToNode);
      break;
    }
    case NodeDataKind.Pat: {
      const id = node.value;
      handle = hir.node<PatId>(id, patIdToNode);
      break;
    }
    case NodeDataKind.PatProp: {
      const id = node.value;
      handle = hir.node<PatPropId>(id, patPropIdToNode);
      break;
    }
    case NodeDataKind.PatElem: {
      const id = node.value;
      handle = hir.node<PatElemId>(id, patElemIdToNode);
      break;
    }
    case NodeDataKind.Param: {
      const id = node.value;
      handle = hir.node<ParamId>(id, paramIdToNode);
      break;
    }
    case NodeDataKind.TypeParam: {
      const id = node.value;
      handle = hir.node<TypeParamId>(id, typeParamIdToNode);
      break;
    }
    case NodeDataKind.Member: {
      const id = node.value;
      handle = hir.node<MemberId>(id, memberIdToNode);
      break;
    }
    case NodeDataKind.Prop: {
      const id = node.value;
      handle = hir.node<PropId>(id, propIdToNode);
      break;
    }
    case NodeDataKind.VarDecl: {
      const id = node.value;
      handle = hir.node<VarDeclId>(id, varDeclIdToNode);
      break;
    }
    case NodeDataKind.Case: {
      const id = node.value;
      handle = hir.node<CaseId>(id, caseIdToNode);
      break;
    }
    case NodeDataKind.EnumMember: {
      const id = node.value;
      handle = hir.node<EnumMemberId>(id, enumMemberIdToNode);
      break;
    }
    case NodeDataKind.ImportSpec: {
      const id = node.value;
      handle = hir.node<ImportSpecId>(id, importSpecIdToNode);
      break;
    }
    case NodeDataKind.ExportSpec: {
      const id = node.value;
      handle = hir.node<ExportSpecId>(id, exportSpecIdToNode);
      break;
    }
    case NodeDataKind.TupleElem: {
      const id = node.value;
      handle = hir.node<TupleElemId>(id, tupleElemIdToNode);
      break;
    }
    case NodeDataKind.Modifier: {
      const id = node.value;
      handle = hir.node<ModifierId>(id, modifierIdToNode);
      break;
    }
    case NodeDataKind.Name: {
      const id = node.value;
      handle = hir.node<NameId>(id, nameIdToNode);
      break;
    }
  }
  const start = hir.start(handle);
  return [start, start];
}

function analyze(
  context: Pinned<CodeLoadContext>,
  key: LoadKey,
  settings: Pinned<TranspileSettings>,
  storedByMocks: StoredByMocks,
  tree: Pinned<AcceptedTree>,
): [Pinned<BoundInInArena>, Pinned<Analyzed>] {
  const { host, resolver, atoms } = context;
  const path = key.path;
  const jsx = settings.jsx.withPragmas(tree.hir.jsxPragmas, atoms);
  const fileJsx = jsx ?? settings.jsx;
  const names = fileJsx.factory.all();
  const jsxFactoryRoot = fileJsx.runtime === JsxRuntime.Classic ? (names.length > 0 ? atoms.intern(names[0].bytes()) : null) : null;
  const fileJsxNames = fileJsx.fragment.all();
  const jsxFragmentRoot =
    fileJsx.runtime === JsxRuntime.Classic ? (fileJsxNames.length > 0 ? atoms.intern(fileJsxNames[0].bytes()) : null) : null;
  const names2 = fileJsx.factory.all();
  const fileJsxRuntime = fileJsx.runtime;
  let atom: SemaAtom | null;
  if (fileJsxRuntime === JsxRuntime.Classic) {
    const all = pinned(new Buf());
    let isFirst = true;
    for (const item of names2) {
      if (!isFirst) all.push(ch("."));
      isFirst = false;
      all.add(item.bytes());
    }
    atom = atoms.intern(all.bytes());
  } else {
    atom = null;
  }
  const names3 = fileJsx.fragment.all();
  const runtime2 = fileJsx.runtime;
  let atom2: SemaAtom | null;
  if (runtime2 === JsxRuntime.Classic) {
    const all = pinned(new Buf());
    let isFirst = true;
    for (const item of names3) {
      if (!isFirst) all.push(ch("."));
      isFirst = false;
      all.add(item.bytes());
    }
    atom2 = atoms.intern(all.bytes());
  } else {
    atom2 = null;
  }
  const runtime = new RuntimeBindOptions(
    jsxFactoryRoot,
    jsxFragmentRoot,
    /* jsxPaths */ [atom, atom2],
    settings.emitsDecoratorMetadata,
    host.hoistsTopLevelVariables(path),
    host.objectPrototypeTakesNames(),
  );
  const declaredModuleType = tree.request.declaredModuleType;
  const jsxMode = jsxModeOf(fileJsx, atoms);
  const bind = new BindOptions(
    tree.request.options.bind.emitStandardClassFields,
    tree.request.options.bind.beforeEs2020,
    tree.request.options.bind.beforeEs2017,
    runtime,
  );
  const importMetaMain2 = importMetaMain(context, key);
  const file = pinned(
    new FileInputs(
      declaredModuleType,
      importMetaMain2,
      host.isLibraryFile(path),
      tree.hostValues,
      jsxMode,
      /* ownName */ allocSliceCopy2(basename(path)),
    ),
  );
  const fold = foldInputsOf(context, storedByMocks);
  const [bound, analysis, hostValues] = analyzeWithHost(context, path, bind, fold, file, tree);
  const analyzed = pinned(
    new Analyzed(
      analysis,
      hostValues,
      settings,
      jsx,
      jsxMode,
      declaredModuleType,
      /* typeWhereImported */ declaredModuleTypeOf(context, path, true),
      /* runsInsideRequire */ false,
      resolverIsPackageTypeModule(resolver, path),
      resolverEnclosingPackage(resolver, path),
      resolverDeclaredSideEffects(resolver, path),
      /* isAotSource */ !tree.request.readsJsdoc && resolverIsInAotPackage(resolver, path),
      importMetaMain2,
    ),
  );
  return [bound, analyzed];
}

function analyzeWithHost(
  context: Pinned<CodeLoadContext>,
  path: Bytes,
  bind: BindOptions,
  fold: Pinned<FoldInputs>,
  file: Pinned<FileInputs>,
  tree: Pinned<AcceptedTree>,
): [Pinned<BoundInInArena>, Pinned<FileAnalysis>, Lasting<[ExprId, HostValue][]>] {
  const file2 = pinned(file.copy());
  const { host, atoms } = context;
  const settings = tree.request.settings;
  const resolve = (specifier: Bytes): Pinned<Buf> | null => resolveMacroImport(context, path, specifier);
  let isTransformed: boolean = false;
  let areEvalsSettled: boolean = false;
  let areFactoriesCopied: boolean = false;
  const moduleFormat = findFormatBySyntax(tree.hir);
  if (moduleFormat !== null) {
    const request = pinned(
      new EarlyTransformRequest(
        path,
        tree.hir,
        moduleFormat,
        /* takesImportStatements */ moduleFormat === ModuleFormat.Esm,
        settings,
        file2.importMetaMain,
      ),
    );
    const ref = new Ref<DynAny | null>(tree.payload);
    const result = host.transformTreeBeforeBinding(atoms, request, ref);
    tree.payload = ref.value;
    isTransformed = result;
  }
  for (;;) {
    const [bound, analysis]: [Pinned<BoundInInArena>, Pinned<FileAnalysis>] = analyzeFile(tree.hir, bind, fold, file2, atoms);
    if (bound.ranOutOfStack) {
      tree.replaceAfterStackOverflow(context);
      file2.hostValues = [];
      const [bound2, analysis]: [Pinned<BoundInInArena>, Pinned<FileAnalysis>] = analyzeFile(tree.hir, bind, fold, file2, atoms);
      return [bound2, analysis, file2.hostValues];
    }
    if (analysis.pendingMacroCalls.length !== 0) {
      const request: MacroRequest = new MacroRequest(tree.hir, analysis);
      const ref = new Ref<DynAny | null>(tree.payload);
      const newValues = host.runMacros(atoms, request, ref);
      tree.payload = ref.value;
      const merged = mergeHostValues(file2.hostValues, newValues);
      if (merged.length !== file2.hostValues.length) {
        file2.hostValues = merged;
        continue;
      }
    }
    const old = isTransformed;
    isTransformed = true;
    if (!old) {
      const request = pinned(new TransformRequest(path, tree.hir, bound, analysis, settings, file2.importMetaMain));
      const ref = new Ref<DynAny | null>(tree.payload);
      const change = host.transformTree(atoms, request, ref);
      tree.payload = ref.value;
      switch (change) {
        case TreeChange.Changed:
          continue;
        case TreeChange.ChangedAndUnfinished:
          isTransformed = false;
          continue;
        default:
          break;
      }
    }
    const list = tree.hir.knownEvaluations;
    if ((list !== null ? list.all() : []).length !== 0) {
      const old = areEvalsSettled;
      areEvalsSettled = true;
      if (!old) {
        const settled = host.findSettledEvals(tree.hir, bound, atoms);
        if (settled.length !== 0) {
          const list = pinned(vecOf(settled.all()));
          tree.hir.settledEvals = arenaFewFromIterIn(list.all());
          continue;
        }
      }
    }
    const old2 = areFactoriesCopied;
    areFactoriesCopied = true;
    if (!old2) {
      const ref = new Ref<DynAny | null>(tree.payload);
      const result = host.copyFactories(atoms, tree.hir, bound, analysis.decisions, ref);
      tree.payload = ref.value;
      if (result === TreeChange.Changed) continue;
    }
    return [bound, analysis, file2.hostValues];
  }
}

function jsxModeOf(jsx: JsxSettings, atoms: Pinned<Interner>): JsxMode {
  if (jsx.runtime === JsxRuntime.Classic) return { kind: JsxModeKind.Classic };
  return {
    kind: JsxModeKind.Automatic,
    value: new AutomaticJsx(atoms.intern(jsx.runtimeSpecifier().bytes()), atoms.intern(jsx.importSource.bytes()), jsx.isDevelopment),
  };
}

export function importMetaMain(context: Pinned<CodeLoadContext>, key: LoadKey): boolean | null {
  const file = new LoadKey(context.host.fileOfModule(key.path), key.loader);
  const isEntryPoint = context.isEntryPoint(file);
  const count = context.entryPointCount();
  if (context.host.mayAnyFileBecomeMainModule()) return null;
  if (!isEntryPoint && context.isEntryPointByAnotherLoader(file)) return null;
  if (!isEntryPoint) return false;
  if (isEntryPoint && count === 1 && file.path.length !== key.path.length) return null;
  if (isEntryPoint && count === 1 && context.host.mayStartWorkers()) return null;
  if (isEntryPoint && count === 1) return true;
  // A worker that runs the entry point is not the main module.
  return null;
}

function resolveMacroImport(context: Pinned<CodeLoadContext>, importer: Bytes, specifier: Bytes): Pinned<Buf> | null {
  const request = new CodeRequest(
    specifier,
    importer,
    cowDeref_U8s(context.host.directoryOf(importer)),
    CodeImportKind.Import,
    CodeImportForm.Macro,
  );
  if (context.host.resolveCode(request).kind !== HostResolutionKind.Unclaimed) return null;
  const code: CodeResolution = resolverResolveCode(context.resolver, request);
  if (code.kind === CodeResolutionKind.File && code.value.hostModule !== null) return null;
  if (code.kind === CodeResolutionKind.File) return Buf.of(code.value.path);
  return null;
}

function mergeHostValues(old: Lasting<[ExprId, HostValue][]>, new_: Lasting<[ExprId, HostValue][]>): Lasting<[ExprId, HostValue][]> {
  if (new_.length === 0) return old;
  const merged = pinned(roomy<[u32, HostValue]>(old.length + new_.length));
  let oldRest = old;
  let newRest = new_;
  while (oldRest.length > 0 && newRest.length > 0) {
    const older = oldRest[0];
    const newer = newRest[0];
    const cmp2 = exprIdCmp(older[0], newer[0]);
    if (cmp2 < 0) {
      merged.push(older);
      oldRest = subarray(oldRest, 1);
    } else if (cmp2 === 0) {
      newRest = subarray(newRest, 1);
    } else {
      merged.push(newer);
      newRest = subarray(newRest, 1);
    }
  }
  merged.add(oldRest);
  merged.add(newRest);
  return sliceIn<[ExprId, HostValue]>(merged.all());
}
