"use on demand";
"use among threads";
import { orderOfBytes } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { saturatingSubU64 } from "../../../rust/integers.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { Vec, filled, madeTimes, mappedList, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, ch, int } from "dough";
import type { ResolvedBuiltins } from "../builtins/resolve.ts";
import { isTestRunner, returnsTestRunner } from "../builtins/table/by-name.ts";
import {
  BUILTIN_FLAGS_IS_COMPILER_HELPER,
  BUILTIN_FLAGS_IS_GLOBAL_OBJECT,
  BuiltinKind,
  Mutability,
  Scope,
} from "../builtins/table/entries.ts";
import type { Options } from "../options.ts";
import type { FixedBuiltins } from "../load/contents.ts";
import type { ScanInput } from "../load/contents/scan.ts";
import { isInNodeModules } from "../load/index.ts";
import { type ParsedSource, parsedSource } from "../load/sources.ts";
import { LoadsOfFile, LoadsOfRun, collectLoadsOfRun, lookAtLoadsOfFile } from "../test-run-loads/index.ts";
import {
  CountsOfScan,
  type FileLeavesOpen,
  FileLeavesOpenKind,
  sayFileLeavesOpen,
  sayPackageTakesFromTestRunner,
  sayScan,
  sayWhatFileReplaces,
} from "../test-run-report/index.ts";
import { findFilesListedByRunner, findFilesLoadedFrom } from "./files-of-run.ts";
import { NamesFromOutside, settleNamesOfHelpers } from "./names-from-outside.ts";
import { ObjectsOutOfSight } from "./out-of-sight.ts";
import { TextReader, endsWithModuleInText, inputsOfFileThatNobodyDescribes } from "./texts.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import {
  BUILTIN_ID_COUNT,
  BuiltinId,
  builtinIdCmp,
  builtinIdFromWire,
  runtimeModuleFromRegistryId,
} from "../../codegen/aot-builtin-ids.ts";
import { MemberLookupKind, canonicalId, findName, hasFlag, lookupEntry, member, members } from "../../codegen/aot-builtin-table.ts";
import { u32Cmp } from "../../common/answers.ts";
import type { Interner, SemaAtom } from "../../sema/atom.ts";
import { FoldInputs } from "../../sema/fold/define-trie.ts";
import type { ExprId } from "../../sema/hir.ts";
import { type ImportSite, ImportSiteKindTag, ImportSpecifierKind, importSiteKindCall } from "../../sema/import-sites.ts";
import type { FileId, Files } from "../../sema/program.ts";
import { type HostModuleId, filesAnalysis, filesIsCompiled } from "../../sema/program/code-graph.ts";
import { CodeResolutionKind, type SiteResolution, SiteResolutionKind } from "../../sema/resolve/code.ts";
import type { FinishedFile } from "../../sema/resolve/code-host.ts";
import { sharedSortUnstable, sharedSortUnstableBy } from "../../sema/util.ts";

export function leftOpenByTextCmp(self: LeftOpenByText, other: LeftOpenByText): int {
  return orderOf(self, other);
}

export const enum LeftOpenByText {
  Nothing,
  SpiesUnderAnyName,
  MocksOfAnyModule,
}

export class FoundInTexts implements Value {
  constructor(
    readonly namesSpied: Pinned<Vec<SemaAtom>>,
    readonly modulesReplaced: Pinned<Vec<SemaAtom>>,
    readonly exportsSpied: Pinned<Vec<[SemaAtom, SemaAtom]>>,
    readonly replacedMembers: Pinned<Vec<BuiltinId>>,
    readonly openedHolders: Pinned<Vec<BuiltinId>>,
    readonly namesAdded: Pinned<Vec<[BuiltinId, SemaAtom]>>,
    readonly leftOpen: LeftOpenByText,
  ) {}

  static default(): FoundInTexts {
    "use inline";
    return new FoundInTexts(
      /* namesSpied */ new Vec<u32>(),
      /* modulesReplaced */ new Vec<u32>(),
      /* exportsSpied */ new Vec<[u32, u32]>(),
      /* replacedMembers */ new Vec<BuiltinId>(),
      /* openedHolders */ new Vec<BuiltinId>(),
      /* namesAdded */ new Vec<[BuiltinId, u32]>(),
      LeftOpenByText.Nothing,
    );
  }
}

export class FileOfRun implements Value {
  constructor(
    public takesFromTestRunner: boolean,
    public runsUnseenCode: boolean,
    public evaluatesUnknownTextAmongItsNames: boolean,
    public inTextsWritten: FoundInTexts,
    public inTextsHandedOn: FoundInTexts,
    public spiesUnderNamesFromOutside: boolean,
    public spiesUnderNamesThatNobodyReads: boolean,
    readonly spiesRead: Inline<Pinned<Vec<ExprId>>>,
    readonly namesOfSpiesRead: Inline<Pinned<Vec<SemaAtom>>>,
    readonly textsPassed: Inline<Pinned<Vec<[u32, SemaAtom]>>>,
    readonly namesStoredOnUnknownObjects: Inline<Pinned<Vec<SemaAtom>>>,
    readonly namesStoredAboveLiterals: Inline<Pinned<Vec<[BuiltinId, SemaAtom]>>>,
    readonly closedHoldersOutOfSight: Inline<Pinned<Vec<BuiltinId>>>,
    readonly loads: Inline<Pinned<LoadsOfFile>>,
  ) {}

  moved(): FileOfRun {
    return new FileOfRun(
      this.takesFromTestRunner,
      this.runsUnseenCode,
      this.evaluatesUnknownTextAmongItsNames,
      this.inTextsWritten,
      this.inTextsHandedOn,
      this.spiesUnderNamesFromOutside,
      this.spiesUnderNamesThatNobodyReads,
      this.spiesRead.moved(),
      this.namesOfSpiesRead.moved(),
      this.textsPassed.moved(),
      this.namesStoredOnUnknownObjects.moved(),
      this.namesStoredAboveLiterals.moved(),
      this.closedHoldersOutOfSight.moved(),
      this.loads.moved(),
    );
  }

  become(this: Pinned<FileOfRun>, other: FileOfRun): void {
    this.takesFromTestRunner = other.takesFromTestRunner;
    this.runsUnseenCode = other.runsUnseenCode;
    this.evaluatesUnknownTextAmongItsNames = other.evaluatesUnknownTextAmongItsNames;
    this.inTextsWritten = other.inTextsWritten;
    this.inTextsHandedOn = other.inTextsHandedOn;
    this.spiesUnderNamesFromOutside = other.spiesUnderNamesFromOutside;
    this.spiesUnderNamesThatNobodyReads = other.spiesUnderNamesThatNobodyReads;
    this.spiesRead.become(other.spiesRead);
    this.namesOfSpiesRead.become(other.namesOfSpiesRead);
    this.textsPassed.become(other.textsPassed);
    this.namesStoredOnUnknownObjects.become(other.namesStoredOnUnknownObjects);
    this.namesStoredAboveLiterals.become(other.namesStoredAboveLiterals);
    this.closedHoldersOutOfSight.become(other.closedHoldersOutOfSight);
    this.loads.become(other.loads);
  }

  static default(): Pinned<FileOfRun> {
    return new FileOfRun(
      /* takesFromTestRunner */ false,
      /* runsUnseenCode */ false,
      /* evaluatesUnknownTextAmongItsNames */ false,
      /* inTextsWritten */ FoundInTexts.default(),
      /* inTextsHandedOn */ FoundInTexts.default(),
      /* spiesUnderNamesFromOutside */ false,
      /* spiesUnderNamesThatNobodyReads */ false,
      /* spiesRead */ new Vec<u32>(),
      /* namesOfSpiesRead */ new Vec<u32>(),
      /* textsPassed */ new Vec<[u32, u32]>(),
      /* namesStoredOnUnknownObjects */ new Vec<u32>(),
      /* namesStoredAboveLiterals */ new Vec<[BuiltinId, u32]>(),
      /* closedHoldersOutOfSight */ new Vec<BuiltinId>(),
      LoadsOfFile.default().moved(),
    );
  }
}

function loadsTestRunner(resolution: SiteResolution): boolean {
  let id: HostModuleId | null;
  switch (resolution.kind) {
    case SiteResolutionKind.Constant:
      if (resolution.value.kind === CodeResolutionKind.HostModule) {
        id = resolution.value.value;
        break;
      }
      if (resolution.value.kind === CodeResolutionKind.File) {
        id = resolution.value.value.hostModule;
        break;
      }
      id = null;
      break;
    case SiteResolutionKind.Computed:
      id = null;
      break;
  }
  const module = id !== null ? runtimeModuleFromRegistryId(id) : null;
  return module !== null && isTestRunner(module);
}

function loadsUnseenCode(request: Pinned<FinishedFile>, site: ImportSite): boolean {
  const { analysis, atoms } = request;
  const kind = site.kind;
  const loads =
    kind.kind === ImportSiteKindTag.ImportCall ||
    kind.kind === ImportSiteKindTag.Require ||
    kind.kind === ImportSiteKindTag.ImportMetaRequire;
  const hasQuery = (text: SemaAtom): boolean => containsChar(atoms.bytes(text), ch("?"));
  const all = analysis.alternativesOf(site.specifier);
  let found: boolean = false;
  for (const item of all) {
    let holds: boolean;
    switch (item.kind) {
      case ImportSpecifierKind.Constant: {
        const text = item.value;
        holds = hasQuery(text);
        break;
      }
      case ImportSpecifierKind.Pattern: {
        const { prefix, suffix } = item;
        holds = loads || hasQuery(prefix) || hasQuery(suffix);
        break;
      }
      case ImportSpecifierKind.OneOf:
      case ImportSpecifierKind.Unknown:
        holds = loads;
        break;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

export function lookAtFileOfRun(
  request: Pinned<FinishedFile>,
  builtins: Pinned<ResolvedBuiltins>,
  input: Pinned<ScanInput>,
): Pinned<FileOfRun> {
  const { hir, analysis } = request;
  const resolutions = request.resolutions;
  if (!input.runsTests || hir.sourceLen === 0) return FileOfRun.default();
  const loads = lookAtLoadsOfFile(request, builtins);
  const found = pinned(
    new FileOfRun(
      /* takesFromTestRunner */ false,
      /* runsUnseenCode */ false,
      /* evaluatesUnknownTextAmongItsNames */ false,
      /* inTextsWritten */ FoundInTexts.default(),
      /* inTextsHandedOn */ FoundInTexts.default(),
      /* spiesUnderNamesFromOutside */ false,
      /* spiesUnderNamesThatNobodyReads */ false,
      /* spiesRead */ new Vec<u32>(),
      /* namesOfSpiesRead */ new Vec<u32>(),
      /* textsPassed */ new Vec<[u32, u32]>(),
      /* namesStoredOnUnknownObjects */ new Vec<u32>(),
      /* namesStoredAboveLiterals */ new Vec<[BuiltinId, u32]>(),
      /* closedHoldersOutOfSight */ new Vec<BuiltinId>(),
      loads.moved(),
    ),
  );
  found.takesFromTestRunner = builtins.mentioned.some(x => returnsTestRunner(x));
  const importSites = analysis.importSites;
  const count = Math.min(importSites.length, resolutions.length);
  for (let i = 0; i < count; i++) {
    const site = importSites[i];
    const resolution = resolutions[i];
    const exprId = importSiteKindCall(site.kind);
    const isDead = exprId !== null && analysis.decisions.isDeadExpr(exprId);
    if (!isDead) {
      const more = loadsTestRunner(resolution);
      found.takesFromTestRunner ||= more;
      const more2 = loadsUnseenCode(request, site);
      found.runsUnseenCode ||= more2;
    }
  }
  const isInPackage = isInNodeModules(request.path);
  const fold = pinned(FoldInputs.default());
  const file = inputsOfFileThatNobodyDescribes();
  const readsTexts = !isInPackage || builtins.evaluatedTexts.length !== 0;
  const texts = readsTexts ? TextReader.new(request, builtins, fold, file) : null;
  if (texts !== null && isInPackage) {
    for (const evaluated of builtins.evaluatedTexts) {
      if (evaluated.texts.length > 0) {
        const body = evaluated.texts.room[evaluated.texts.length - 1];
        texts.keepWhole(evaluated.call, request.atoms.bytes(body));
      }
    }
  }
  const objects = ObjectsOutOfSight.new(request, builtins);
  const names = NamesFromOutside.new(request, builtins, isInPackage);
  const exprs = hir.exprs;
  const exprsCount = exprs.length;
  for (let i = 0; i < exprsCount; i++) {
    const node = exprs[i];
    if (analysis.decisions.isDeadExpr(i)) continue;
    if (texts !== null && !isInPackage) texts.lookAt(i, node.kind);
    objects.lookAt(i, node.kind);
    names.lookAt(i, node.kind);
  }
  found.evaluatesUnknownTextAmongItsNames = objects.evaluatesUnknownTextAmongItsNames;
  found.runsUnseenCode ||= objects.evaluatesUnknownText;
  found.closedHoldersOutOfSight.become(objects.takeClosedHolders());
  if (texts !== null) {
    const [lhs, lhs2]: [FoundInTexts, FoundInTexts] = texts.finish(input.builtinNames);
    found.inTextsWritten = lhs;
    found.inTextsHandedOn = lhs2;
  }
  names.finish(found);
  return found;
}

export const enum WhoseFile {
  OfTests,
  OfProduct,
  OfNeither,
}

export class RunContents implements Value {
  constructor(
    readonly whose: Inline<Pinned<Vec<WhoseFile>>>,
    readonly rejectsUncompiledCode: Inline<Pinned<Vec<boolean>>>,
    public spiesUnderAnyName: boolean,
    readonly namesSpied: Inline<Pinned<Vec<SemaAtom>>>,
    readonly modulesReplacedInText: Inline<Pinned<Vec<SemaAtom>>>,
    readonly exportsSpiedInText: Inline<Pinned<Vec<[SemaAtom, SemaAtom]>>>,
    public mocksAnyModule: boolean,
    public loaderFunctionsAnswerRequires: boolean,
    readonly preloads: Inline<Pinned<Vec<FileId>>>,
    readonly namesAdded: Inline<Pinned<Vec<[BuiltinId, SemaAtom]>>>,
    readonly membersWrittenAsReads: Lasting<u32[]>,
    readonly loads: Inline<Pinned<LoadsOfRun>>,
    readonly testFiles: Inline<Pinned<Vec<FileId>>>,
    readonly counts: Inline<Pinned<CountsOfScan>>,
  ) {}

  moved(): RunContents {
    return new RunContents(
      this.whose.moved(),
      this.rejectsUncompiledCode.moved(),
      this.spiesUnderAnyName,
      this.namesSpied.moved(),
      this.modulesReplacedInText.moved(),
      this.exportsSpiedInText.moved(),
      this.mocksAnyModule,
      this.loaderFunctionsAnswerRequires,
      this.preloads.moved(),
      this.namesAdded.moved(),
      this.membersWrittenAsReads,
      this.loads.moved(),
      this.testFiles.moved(),
      this.counts.moved(),
    );
  }

  static default(): Pinned<RunContents> {
    return new RunContents(
      new Vec<WhoseFile>(),
      /* rejectsUncompiledCode */ new Vec<boolean>(),
      /* spiesUnderAnyName */ false,
      /* namesSpied */ new Vec<u32>(),
      /* modulesReplacedInText */ new Vec<u32>(),
      /* exportsSpiedInText */ new Vec<[u32, u32]>(),
      /* mocksAnyModule */ false,
      /* loaderFunctionsAnswerRequires */ false,
      /* preloads */ new Vec<u32>(),
      /* namesAdded */ new Vec<[BuiltinId, u32]>(),
      /* membersWrittenAsReads */ [],
      LoadsOfRun.default().moved(),
      /* testFiles */ new Vec<u32>(),
      CountsOfScan.default().moved(),
    );
  }

  takeWhatTextsDo(this: Pinned<RunContents>, found: FoundInTexts): void {
    this.namesSpied.add(found.namesSpied.all());
    this.modulesReplacedInText.add(found.modulesReplaced.all());
    this.exportsSpiedInText.add(found.exportsSpied.all());
    this.spiesUnderAnyName ||= leftOpenByTextCmp(found.leftOpen, LeftOpenByText.SpiesUnderAnyName) >= 0;
    this.mocksAnyModule ||= leftOpenByTextCmp(found.leftOpen, LeftOpenByText.MocksOfAnyModule) >= 0;
  }

  isReplacedInText(this: Pinned<RunContents>, atoms: Pinned<Interner>, path: Bytes): boolean {
    "use inline";
    return this.modulesReplacedInText.all().some(x => endsWithModuleInText(path, atoms.bytes(x)));
  }

  planOfFiles(this: Pinned<RunContents>): Pinned<TestRunPlan> {
    const all = this.whose.all();
    const isTestFile = pinned(vecOf(filled(this.whose.length, false)));
    for (const file of this.testFiles.all()) isTestFile.room[file] = true;
    mappedList<WhoseFile, boolean>(all, item => item === WhoseFile.OfProduct);
    return new TestRunPlan(new Vec<boolean>(), new Vec<boolean>());
  }
}

export class RunInput implements Value {
  constructor(
    readonly files: Files,
    readonly options: Pinned<Options>,
    readonly replacedBuiltins: Lasting<u32[]>,
    readonly inParallel: (a: usize, b: (a: usize) => void) => void,
  ) {}
}

function mayBeReplacedByTests(place: BuiltinId): boolean {
  const entry = lookupEntry(place);
  const isGlobal = (holder: BuiltinId): boolean => hasFlag(holder, BUILTIN_FLAGS_IS_GLOBAL_OBJECT);
  let holds: boolean =
    entry.mutability === Mutability.AlwaysLocked &&
    entry.scope === Scope.Realm &&
    (entry.flags & BUILTIN_FLAGS_IS_COMPILER_HELPER) !== BUILTIN_FLAGS_IS_COMPILER_HELPER &&
    canonicalId(place) !== BuiltinId.Bun;
  if (holds) {
    switch (entry.kind) {
      case BuiltinKind.Function:
      case BuiltinKind.Method:
      case BuiltinKind.Accessor:
      case BuiltinKind.DataProperty:
        holds = entry.holder !== null;
        break;
      case BuiltinKind.Constructor:
      case BuiltinKind.Namespace: {
        const holder = entry.holder;
        holds = holder !== null && isGlobal(holder);
        break;
      }
      default:
        holds = false;
        break;
    }
  }
  return holds;
}

const FOLDED_BY_IN_EVERY_RUN: [BuiltinId, BuiltinId, BuiltinId, BuiltinId] = [
  BuiltinId.Symbol,
  BuiltinId.SymbolFor,
  BuiltinId.ObjectDefineProperty,
  BuiltinId.ObjectDefineProperties,
];

function isFoldedByInEveryRun(place: BuiltinId): boolean {
  "use inline";
  const placeCanonicalId = canonicalId(place);
  return (
    placeCanonicalId === FOLDED_BY_IN_EVERY_RUN[0] ||
    placeCanonicalId === FOLDED_BY_IN_EVERY_RUN[1] ||
    placeCanonicalId === FOLDED_BY_IN_EVERY_RUN[2] ||
    placeCanonicalId === FOLDED_BY_IN_EVERY_RUN[3]
  );
}

function listMembersWrittenAsReads(replaced: Lasting<u32[]>): Lasting<u32[]> {
  const isListed = pinned(vecOf(filled(BUILTIN_ID_COUNT, false)));
  for (const number of replaced) if (number < isListed.length) isListed.room[number] = true;
  for (let place = 0; place < BUILTIN_ID_COUNT; place++) {
    const place2 = builtinIdFromWire(place);
    if (place2 === null) continue;
    if (isFoldedByInEveryRun(place2)) continue;
    if (!mayBeReplacedByTests(place2)) continue;
    isListed.room[place2] = true;
    isListed.room[canonicalId(place2)] = true;
    for (const member of members(canonicalId(place2))) {
      if (lookupEntry(member).kind === BuiltinKind.Prototype) {
        isListed.room[member] = true;
        isListed.room[canonicalId(member)] = true;
      }
    }
  }
  const all = pinned(new Vec<u32>());
  for (let item = 0; item < BUILTIN_ID_COUNT; item++) {
    if (!isListed.room[item]) continue;
    all.push(item);
  }
  return all.all();
}

export function fixWhatEveryRunFoldsBy(replaced: Lasting<u32[]>, fixed: FixedBuiltins): void {
  for (const place of [
    FOLDED_BY_IN_EVERY_RUN[0],
    FOLDED_BY_IN_EVERY_RUN[1],
    FOLDED_BY_IN_EVERY_RUN[2],
    FOLDED_BY_IN_EVERY_RUN[3],
  ] as const) {
    if (searchBy(replaced, x => orderOf(x, place)) instanceof ThrownUsize) fixed.note(place);
  }
}

export function fixPlacesOnTheWay(builtins: Pinned<ResolvedBuiltins>, fixed: FixedBuiltins): void {
  builtins.forEachLockedBuiltin(builtin => {
    let place = builtin;
    for (;;) {
      const holder = lookupEntry(place).holder;
      if (holder === null) break;
      if (mayBeReplacedByTests(place)) fixed.note(place);
      place = canonicalId(holder);
    }
  });
}

export function runsUnseenCode(source: ParsedSource): boolean {
  return runsUnseenCodeWithoutRequire(source) || source.contents.names.loadsByUnknownPath || source.builtins.getHandsOnLoaderOfPaths();
}

export function runsUnseenCodeWithoutRequire(source: ParsedSource): boolean {
  "use inline";
  return (
    source.ofRun.runsUnseenCode ||
    source.ofRun.loads.namesFileWithQuery !== null ||
    source.contents.names.filesMissingAtBuildAt.length !== 0 ||
    source.contents.startsWorkerOutOfSight
  );
}

function countModulesMocked(files: Files, file: FileId): [usize, boolean] {
  const analysis = filesAnalysis(files, file);
  let spelled: usize = 0;
  let mocksUnspelledModule: boolean = false;
  for (const site of analysis.importSites) {
    const kind = site.kind;
    if (kind.kind !== ImportSiteKindTag.MockModule) continue;
    const call = kind.value;
    if (analysis.decisions.isDeadExpr(call)) continue;
    for (const name of analysis.alternativesOf(site.specifier)) {
      if (name.kind === ImportSpecifierKind.Constant) spelled++;
      else mocksUnspelledModule = true;
    }
  }
  return [spelled, mocksUnspelledModule];
}

class TextsThatCount implements Value {
  constructor(
    readonly counts: Pinned<Vec<boolean>>,
    readonly filesRead: usize,
    readonly runners: usize,
    readonly runnersBesideAll: usize,
  ) {}
}

function settleTextsWritten(input: RunInput, whose: Lasting<WhoseFile[]>): TextsThatCount {
  const files = input.files;
  const count = files.modules.length;
  const isRead = (file: FileId): boolean => filesIsCompiled(files, file) && whose[file] !== WhoseFile.OfProduct;
  const stops = (file: FileId): boolean => !isRead(file);
  const all = files.codeGraph.compiledFiles;
  const read = pinned(new Vec<u32>());
  for (const item of all) {
    if (!isRead(item)) continue;
    read.push(item);
  }
  const each = pinned(new Vec<u32>());
  const referrers = pinned(vecOf(madeTimes(count, (): Pinned<Vec<u32>> => each.clone())));
  for (const file of read.all()) {
    for (const loaded of files.module(file).codeEdges) {
      if (!isRead(loaded)) continue;
      referrers.room[loaded].push(file);
    }
  }
  const readAll = read.all();
  const runners = pinned(new Vec<u32>());
  for (const item of readAll) {
    const source = parsedSource(files, item);
    if (!(source === null || runsUnseenCode(source))) continue;
    runners.push(item);
  }
  const comesToRunner = pinned(vecOf(filled(count, false)));
  const pending = pinned(runners.clone());
  pending.retain(file => {
    const old = comesToRunner.room[file];
    comesToRunner.room[file] = true;
    return !old;
  });
  while (pending.length > 0) {
    const file = pending.pop();
    for (const referrer of referrers.room[file].all()) {
      const old = comesToRunner.room[referrer];
      comesToRunner.room[referrer] = true;
      if (!old) pending.push(referrer);
    }
  }
  const testFiles = findFilesListedByRunner(input).testFiles;
  const testFilesAll = testFiles.all();
  const running = pinned(new Vec<u32>());
  for (const item of testFilesAll) {
    if (!comesToRunner.room[item]) continue;
    running.push(item);
  }
  const counts = pinned(findFilesLoadedFrom(files, running, stops));
  const isReachedByTests = pinned(findFilesLoadedFrom(files, testFiles, stops));
  const runnersAll = runners.all();
  let runnersBesideAll = 0;
  for (const item of runnersAll) {
    if (!!isReachedByTests.room[item]) continue;
    runnersBesideAll++;
  }
  const everyTextCounts = runnersBesideAll > 0 || !input.options.aot.onlyTestsLoadCodeFromDisk;
  for (const file of read.all()) counts.room[file] ||= everyTextCounts || (!isReachedByTests.room[file] && runners.length !== 0);
  return new TextsThatCount(counts, read.length, runners.length, runnersBesideAll);
}

function sortByBytes(texts: Pinned<Vec<SemaAtom>>, atoms: Pinned<Interner>): void {
  sharedSortUnstableBy<SemaAtom>(texts.all(), (given, given2) => orderOfBytes(atoms.bytes(given), atoms.bytes(given2)));
  texts.dedup((x, y) => x === y);
}

function listNamesAdded(
  holders: Pinned<Vec<BuiltinId>>,
  names: Pinned<Vec<SemaAtom>>,
  atoms: Pinned<Interner>,
): Vec<[BuiltinId, SemaAtom]> {
  sharedSortUnstable<BuiltinId>(holders.all(), builtinIdCmp);
  holders.dedup((x, y) => x === y);
  if (holders.length === 0) return new Vec<[BuiltinId, u32]>();
  sortByBytes(names, atoms);
  const isNew = (holder: BuiltinId, name: SemaAtom): boolean => {
    const listed = findName(atoms.bytes(name));
    const memberLookup = listed !== null ? member(holder, listed) : null;
    return !(memberLookup !== null && memberLookup.kind === MemberLookupKind.Found);
  };
  const added = pinned(new Vec<[BuiltinId, u32]>());
  for (const holder of holders.all()) {
    for (const name of names.all()) {
      if (!isNew(holder, name)) continue;
      added.push([holder, name]);
    }
  }
  return added.moved();
}

export function listNamesThatTestsMayAdd(files: Files, whose: Lasting<WhoseFile[]>): Vec<[BuiltinId, SemaAtom]> {
  const holders = pinned(new Vec<BuiltinId>());
  const namesStored = pinned(new Vec<u32>());
  const aboveLiterals = pinned(new Vec<[BuiltinId, u32]>());
  for (const file of files.codeGraph.compiledFiles) {
    const source = parsedSource(files, file);
    if (source !== null && whose[file] === WhoseFile.OfTests) {
      holders.add(source.ofRun.closedHoldersOutOfSight.all());
      namesStored.add(source.ofRun.namesStoredOnUnknownObjects.all());
      aboveLiterals.add(source.ofRun.namesStoredAboveLiterals.all());
    }
  }
  const added = pinned(listNamesAdded(holders, namesStored, files.atoms));
  const builtinIds = aboveLiterals.all();
  for (const [holder, name] of builtinIds) {
    for (const pair of listNamesAdded(vecOf([holder]), vecOf([name]), files.atoms).all()) {
      if (!added.all().some(other => other[0] === pair[0] && other[1] === pair[1])) added.push(pair);
    }
  }
  return added.moved();
}

export function collectRunContents(input: RunInput, given: [Pinned<Vec<WhoseFile>>, Pinned<Vec<boolean>>]): Pinned<RunContents> {
  const [whose, rejectsUncompiledCode] = given;
  const started = nanoseconds(true);
  const files = input.files;
  const atoms = input.files.atoms;
  const textsWritten = settleTextsWritten(input, whose.all());
  const listed = findFilesListedByRunner(input);
  const membersWrittenAsReads = listMembersWrittenAsReads(input.replacedBuiltins);
  const preloads = listed.preloads;
  const loads = collectLoadsOfRun(files, input.options);
  const testFiles = listed.testFiles;
  const run = pinned(
    new RunContents(
      whose.moved(),
      rejectsUncompiledCode.moved(),
      /* spiesUnderAnyName */ false,
      /* namesSpied */ new Vec<u32>(),
      /* modulesReplacedInText */ new Vec<u32>(),
      /* exportsSpiedInText */ new Vec<[u32, u32]>(),
      /* mocksAnyModule */ false,
      /* loaderFunctionsAnswerRequires */ false,
      preloads.moved(),
      /* namesAdded */ new Vec<[BuiltinId, u32]>(),
      membersWrittenAsReads,
      loads.moved(),
      testFiles.moved(),
      CountsOfScan.default().moved(),
    ),
  );
  const counts = pinned(
    new CountsOfScan(
      /* filesAtStart */ textsWritten.filesRead,
      files.codeGraph.compiledFiles.length - textsWritten.filesRead,
      /* milliseconds */ new Wide(0n, 0n),
      input.replacedBuiltins.length,
      /* namesAdded */ 0,
      /* exports */ 0,
      /* modules */ 0,
      /* handedOn */ 0,
      /* mocksAnyModule */ false,
      /* handsOnAnyModule */ false,
      /* spiesOnObjectsFromSomewhere */ false,
      /* textsLeftOut */ 0,
      textsWritten.filesRead,
      textsWritten.runners,
      textsWritten.runnersBesideAll,
    ),
  );
  const helpers = pinned(new Vec<u32>());
  for (const file of files.codeGraph.compiledFiles) {
    const source = parsedSource(files, file);
    if (source === null) {
      run.spiesUnderAnyName = true;
      run.mocksAnyModule = true;
      continue;
    }
    const { builtins, ofRun } = source;
    if (ofRun.spiesUnderNamesFromOutside) helpers.push(file);
    run.spiesUnderAnyName ||= ofRun.spiesUnderNamesThatNobodyReads;
    run.namesSpied.add(ofRun.namesOfSpiesRead.all());
    const whose = run.whose.room[file];
    const path = files.module(file).path.pretty;
    if (ofRun.spiesUnderNamesThatNobodyReads) {
      const what: FileLeavesOpen = { kind: FileLeavesOpenKind.SpiesUnderNamesFromOutside, textsPassed: 0 };
      sayFileLeavesOpen(path, what);
    }
    const names = source.contents.names;
    const [modulesMocked, mocksUnspelledModule]: [usize, boolean] = countModulesMocked(files, file);
    const mocksUnspelledModule2 = mocksUnspelledModule || builtins.handsMockOn;
    const isInPackage = isInNodeModules(path);
    counts.modules += modulesMocked;
    counts.exports += builtins.spyCalls.length;
    counts.mocksAnyModule ||= mocksUnspelledModule2;
    counts.spiesOnObjectsFromSomewhere ||= builtins.handsSpyOn;
    if (isInPackage) {
      const spies = builtins.handsSpyOn || ofRun.spiesUnderNamesFromOutside;
      sayPackageTakesFromTestRunner(path, mocksUnspelledModule2, spies);
    }
    if (builtins.handsSpyOn) sayFileLeavesOpen(path, { kind: FileLeavesOpenKind.LetsSpyOnGo });
    if (builtins.storesLoaderFunctions) sayFileLeavesOpen(path, { kind: FileLeavesOpenKind.MayStoreLoaderFunction });
    const handsOnUnspelledModule =
      whose !== WhoseFile.OfProduct && (names.loadsByUnknownName || names.loadsByUnknownPath || builtins.getLoadsUnknownModules());
    counts.handsOnAnyModule ||= handsOnUnspelledModule;
    if (mocksUnspelledModule2 && !isInPackage) sayFileLeavesOpen(path, { kind: FileLeavesOpenKind.MocksUnspelledModule });
    else if (handsOnUnspelledModule) sayFileLeavesOpen(path, { kind: FileLeavesOpenKind.HandsOnUnspelledModule });
    if (whose !== WhoseFile.OfProduct) sayWhatFileReplaces(path, builtins.replacedMembers);
    if (whose !== WhoseFile.OfTests) continue;
    run.spiesUnderAnyName ||= ofRun.evaluatesUnknownTextAmongItsNames;
    const { inTextsWritten: written, inTextsHandedOn: handedOn } = ofRun;
    const other = written.leftOpen;
    const leftOpenByText = handedOn.leftOpen;
    if ((leftOpenByTextCmp(leftOpenByText, other) < 0 ? other : leftOpenByText) !== LeftOpenByText.Nothing) {
      const loadsByUnknownPath = names.loadsByUnknownPath || builtins.getHandsOnLoaderOfPaths();
      const what: FileLeavesOpen = { kind: FileLeavesOpenKind.HoldsTextThatSpies, loadsByUnknownPath };
      sayFileLeavesOpen(path, what);
    }
    run.takeWhatTextsDo(handedOn);
    const holdsText =
      written.leftOpen !== LeftOpenByText.Nothing ||
      written.namesSpied.length !== 0 ||
      written.modulesReplaced.length !== 0 ||
      written.exportsSpied.length !== 0;
    if (textsWritten.counts.room[file]) run.takeWhatTextsDo(written);
    else counts.textsLeftOut += bitOf(holdsText);
  }
  sharedSortUnstable<FileId>(helpers.all(), u32Cmp);
  const ofHelpers = settleNamesOfHelpers(files, helpers.all());
  run.namesSpied.add(ofHelpers.names.all());
  const all = helpers.all();
  const ofHelpersAll = ofHelpers.textsPassed.all();
  const count = Math.min(all.length, ofHelpersAll.length);
  for (let i = 0; i < count; i++) {
    const helper = all[i];
    const textsPassed = ofHelpersAll[i];
    const what: FileLeavesOpen = { kind: FileLeavesOpenKind.SpiesUnderNamesFromOutside, textsPassed };
    sayFileLeavesOpen(files.module(helper).path.pretty, what);
    run.spiesUnderAnyName ||= textsPassed === 0;
  }
  sortByBytes(run.namesSpied, atoms);
  sortByBytes(run.modulesReplacedInText, atoms);
  sharedSortUnstableBy<[SemaAtom, SemaAtom]>(run.exportsSpiedInText.all(), (left, right) => {
    const bytes = (it: [SemaAtom, SemaAtom]): [Bytes, Bytes] => [atoms.bytes(it[0]), atoms.bytes(it[1])];
    const leftBytes = bytes(left);
    const rightBytes = bytes(right);
    return orderOfBytes(leftBytes[0], rightBytes[0]) || orderOfBytes(leftBytes[1], rightBytes[1]);
  });
  run.exportsSpiedInText.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  run.namesAdded.become(listNamesThatTestsMayAdd(files, run.whose.all()));
  counts.namesAdded = run.namesAdded.length;
  counts.handedOn = run.namesSpied.length;
  counts.mocksAnyModule ||= run.mocksAnyModule;
  counts.spiesOnObjectsFromSomewhere ||= run.spiesUnderAnyName;
  counts.milliseconds = new Wide(saturatingSubU64(nanoseconds(true), started) / 0xf4240n, 0n);
  run.counts.become(counts);
  sayScan(run.counts);
  return run;
}

export class TestRunPlan implements Value {
  constructor(
    readonly mayBeEvicted: Inline<Pinned<Vec<boolean>>>,
    readonly isReloadable: Inline<Pinned<Vec<boolean>>>,
  ) {}

  become(this: Pinned<TestRunPlan>, other: TestRunPlan): void {
    this.mayBeEvicted.become(other.mayBeEvicted);
    this.isReloadable.become(other.isReloadable);
  }

  moved(): TestRunPlan {
    return new TestRunPlan(this.mayBeEvicted.moved(), this.isReloadable.moved());
  }

  static default(): Pinned<TestRunPlan> {
    "use inline";
    return new TestRunPlan(new Vec<boolean>(), new Vec<boolean>());
  }
}
