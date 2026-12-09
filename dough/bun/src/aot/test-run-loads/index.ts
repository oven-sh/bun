"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, endsWith, isSame, startsWith } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { type Aim, ToRef, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, mappedList, pinned, searchBy } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import type { ResolvedBuiltins } from "../builtins/resolve.ts";
import { isModuleCache, isTableOfLoaders } from "../builtins/resolve/module-cache.ts";
import { isPlugin } from "../builtins/table/by-name.ts";
import { DiagnosticsDiagnostic, type ProgramView, Span } from "../diagnostics.ts";
import type { Diagnostics } from "../diagnostics/front-end.ts";
import { CodesCode } from "../diagnostic-codes.ts";
import type { Options } from "../options.ts";
import { parsedSource } from "../load/sources.ts";
import {
  ChangedOnDisk,
  addPathsWithQuery,
  findFileInFrontOfQuery,
  namesFileWithQuery as changedOnDiskNamesFileWithQuery,
  writeWholeStart,
} from "./changed-on-disk.ts";
import { findFilesTakenOutBehindFactories, lookAtFactoriesThatMayWait } from "./factories-in-flight.ts";
import { type TextOfRun, TextOfRunKind, findLibraryModulesThatEntriesMayAnswer, lookAtKeys } from "./keys-of-cache.ts";
import { sayEntriesMayAnswer, sayFileChangedOnDisk, sayFilesTakenOutBehindFactories, sayWhyEveryFile } from "../test-run-report/index.ts";
import type { RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import { resetsModules } from "../../codegen/aot-builtin-table.ts";
import { fileIdAndU32CmpOrd2, u32Cmp } from "../../common/answers.ts";
import { isAbsolute } from "../../paths/index.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import { type BoundInInArena, ParentKind } from "../../sema/bind/index.ts";
import { fromNative } from "../../sema/driver/host.ts";
import type { ExprId } from "../../sema/hir.ts";
import { fileInMemberKey, fileInTypeAssertionOperand } from "../../sema/hir/expr-flags.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import { type FileId, type Files, fileIdCmp } from "../../sema/program.ts";
import { byteRangeOfNode } from "../../sema/program/code-file.ts";
import { type CodeAnswer, CodeAnswerKind, ComputedTargetsKind, filesCompiled, filesIsCompiled } from "../../sema/program/code-graph.ts";
import { parentDirectory } from "../../sema/resolve.ts";
import type { FinishedFile } from "../../sema/resolve/code-host.ts";
import { sharedSortUnstable, sharedSortUnstable4, sharedSortUnstableByKey } from "../../sema/util.ts";
import type { OfBuf } from "../../common/manuals.ts";
import type { HashSet } from "../../model/std/collections/hash/set.ts";

const THIS_DELETES_A: Bytes = letters("This deletes a module from require.cache under a key that the build can't work out");
const THIS_FILE_PASSES: Bytes = letters("This file passes require.cache to code that may delete anything from it");
const THIS_PASSES_ON: Bytes = letters("This passes on an entry of require.cache under a key that the build can't work out");

export const enum FileOfKeyKind {
  Site,
  Path,
}
export type FileOfKey =
  { readonly kind: FileOfKeyKind.Site; readonly value: u32 } | { readonly kind: FileOfKeyKind.Path; readonly value: SemaAtom };

export const enum WhyEveryFile {
  NamesPlugin,
  LoadsFileUnderQuery,
  TakesOutUnderUnknownKey,
  HandsEntryOnUnderUnknownKey,
  HandsTableOn,
  StoresLoader,
  ResetsModules,
}

function whyEveryFileDescribe(self: WhyEveryFile): string {
  switch (self) {
    case WhyEveryFile.NamesPlugin:
      return "names Bun.plugin";
    case WhyEveryFile.LoadsFileUnderQuery:
      return "loads a file under a query";
    case WhyEveryFile.TakesOutUnderUnknownKey:
      return "takes a key out of require.cache that it does not spell";
    case WhyEveryFile.HandsEntryOnUnderUnknownKey:
      return "hands on an entry of require.cache under a key that it does not spell";
    case WhyEveryFile.HandsTableOn:
      return "hands require.cache on";
    case WhyEveryFile.StoresLoader:
      return "stores a loader into Module._extensions";
    default:
      return "names resetModules of the test runner";
  }
}

function whyEveryFileTakesFilesOut(self: WhyEveryFile): boolean {
  "use inline";
  switch (self) {
    case WhyEveryFile.TakesOutUnderUnknownKey:
    case WhyEveryFile.HandsEntryOnUnderUnknownKey:
    case WhyEveryFile.HandsTableOn:
    case WhyEveryFile.ResetsModules:
      return true;
    default:
      return false;
  }
}

function whyEveryFileNotice(self: WhyEveryFile): Bytes | null {
  switch (self) {
    case WhyEveryFile.NamesPlugin:
      return letters("This uses Bun.plugin");
    case WhyEveryFile.LoadsFileUnderQuery:
      return letters("This loads a file with a query string");
    case WhyEveryFile.TakesOutUnderUnknownKey:
      return THIS_DELETES_A;
    case WhyEveryFile.HandsEntryOnUnderUnknownKey:
      return THIS_PASSES_ON;
    case WhyEveryFile.HandsTableOn:
      return THIS_FILE_PASSES;
    case WhyEveryFile.StoresLoader:
      return letters("This file may register a loader for a file extension");
    default:
      return null;
  }
}

export class LoadsOfFile implements Value {
  constructor(
    readonly filesTakenOut: Inline<Pinned<Vec<FileOfKey>>>,
    readonly partsOfKeysTakenOut: Inline<Pinned<Vec<[SemaAtom, SemaAtom | null]>>>,
    readonly startsOfKeysTakenOut: Inline<Pinned<Vec<[TextOfRun, u32]>>>,
    public takesAnyFileOut: [WhyEveryFile, u32] | null,
    public namesFileWithQuery: u32 | null,
    readonly pathsInFrontOfQueries: Inline<Pinned<Vec<[SemaAtom, u32]>>>,
    readonly startsOfKeysStored: Inline<Pinned<Vec<[SemaAtom, SemaAtom | null]>>>,
    public storesUnderKeyNobodyReads: boolean,
    readonly sitesMockedByFactoriesThatMayWait: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): LoadsOfFile {
    return new LoadsOfFile(
      this.filesTakenOut.moved(),
      this.partsOfKeysTakenOut.moved(),
      this.startsOfKeysTakenOut.moved(),
      this.takesAnyFileOut,
      this.namesFileWithQuery,
      this.pathsInFrontOfQueries.moved(),
      this.startsOfKeysStored.moved(),
      this.storesUnderKeyNobodyReads,
      this.sitesMockedByFactoriesThatMayWait.moved(),
    );
  }

  become(this: Pinned<LoadsOfFile>, other: LoadsOfFile): void {
    this.filesTakenOut.become(other.filesTakenOut);
    this.partsOfKeysTakenOut.become(other.partsOfKeysTakenOut);
    this.startsOfKeysTakenOut.become(other.startsOfKeysTakenOut);
    this.takesAnyFileOut = other.takesAnyFileOut;
    this.namesFileWithQuery = other.namesFileWithQuery;
    this.pathsInFrontOfQueries.become(other.pathsInFrontOfQueries);
    this.startsOfKeysStored.become(other.startsOfKeysStored);
    this.storesUnderKeyNobodyReads = other.storesUnderKeyNobodyReads;
    this.sitesMockedByFactoriesThatMayWait.become(other.sitesMockedByFactoriesThatMayWait);
  }

  static default(): Pinned<LoadsOfFile> {
    "use inline";
    return new LoadsOfFile(
      /* filesTakenOut */ new Vec<FileOfKey>(),
      /* partsOfKeysTakenOut */ new Vec<[u32, u32 | null]>(),
      /* startsOfKeysTakenOut */ new Vec<[TextOfRun, u32]>(),
      /* takesAnyFileOut */ null,
      /* namesFileWithQuery */ null,
      /* pathsInFrontOfQueries */ new Vec<[u32, u32]>(),
      /* startsOfKeysStored */ new Vec<[u32, u32 | null]>(),
      /* storesUnderKeyNobodyReads */ false,
      /* sitesMockedByFactoriesThatMayWait */ new Vec<u32>(),
    );
  }
}

function isObjectOfMember(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: ExprId): boolean {
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(object);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) !== object) {
      const key = fileInMemberKey(hir, parent);
      if (key !== null) {
        const asked = key[0];
        if (asked === object) return true;
      }
      return false;
    }
    object = parent;
  }
  return false;
}

function lookAtWhatGoesOutOfSight(request: Pinned<FinishedFile>, builtins: Pinned<ResolvedBuiltins>, found: Pinned<LoadsOfFile>): void {
  if (!builtins.losesSightOfModuleCache && !builtins.resetsModules) return;
  const { hir, bound } = request;
  const plugin: Gc<Ref<u32 | null>> = new Ref<u32 | null>(null);
  const tableItself: Gc<Ref<u32 | null>> = new Ref<u32 | null>(null);
  const loaders: Gc<Ref<u32 | null>> = new Ref<u32 | null>(null);
  const reset: Gc<Ref<u32 | null>> = new Ref<u32 | null>(null);
  const end = hir.exprs.length;
  for (let expression = 0; expression < end; expression++) {
    const named = builtins.builtinOfExpression(expression);
    if (named === null) continue;
    let first: Aim<u32 | null>;
    if (isPlugin(named)) first = new ToRef<u32 | null>(plugin);
    else if (isModuleCache(named) && !isObjectOfMember(hir, bound, expression)) first = new ToRef<u32 | null>(tableItself);
    else if (isTableOfLoaders(named)) first = new ToRef<u32 | null>(loaders);
    else if (resetsModules(named)) first = new ToRef<u32 | null>(reset);
    else continue;
    const at = byteRangeOfNode(hir, { kind: NodeDataKind.Expr, value: expression })[0];
    const firstAimed: u32 | null = aimed(first);
    aim<u32 | null>(first, firstAimed !== null ? Math.min(firstAimed, at) : at);
  }
  const handsTableOn = builtins.handsModuleCacheOn;
  const namesPlugin2 = builtins.mentioned.some(x => isPlugin(x));
  const why: [WhyEveryFile, u32 | null] = handsTableOn
    ? [WhyEveryFile.HandsTableOn, tableItself.value]
    : builtins.resetsModules
      ? [WhyEveryFile.ResetsModules, reset.value]
      : namesPlugin2
        ? [WhyEveryFile.NamesPlugin, plugin.value]
        : builtins.namesPlugin
          ? [WhyEveryFile.ResetsModules, reset.value]
          : [WhyEveryFile.StoresLoader, loaders.value];
  found.takesAnyFileOut = [why[0], why[1] ?? 0];
  found.storesUnderKeyNobodyReads = handsTableOn;
}

export function lookAtLoadsOfFile(request: Pinned<FinishedFile>, builtins: Pinned<ResolvedBuiltins>): Pinned<LoadsOfFile> {
  const namesFile = changedOnDiskNamesFileWithQuery(request);
  const { spelled, unspelledAt } = namesFile;
  const found = pinned(
    new LoadsOfFile(
      /* filesTakenOut */ new Vec<FileOfKey>(),
      /* partsOfKeysTakenOut */ new Vec<[u32, u32 | null]>(),
      /* startsOfKeysTakenOut */ new Vec<[TextOfRun, u32]>(),
      /* takesAnyFileOut */ null,
      /* namesFileWithQuery */ unspelledAt,
      /* pathsInFrontOfQueries */ spelled.moved(),
      /* startsOfKeysStored */ new Vec<[u32, u32 | null]>(),
      /* storesUnderKeyNobodyReads */ false,
      /* sitesMockedByFactoriesThatMayWait */ new Vec<u32>(),
    ),
  );
  lookAtWhatGoesOutOfSight(request, builtins, found);
  lookAtKeys(request, builtins, found);
  lookAtFactoriesThatMayWait(request, found);
  return found;
}

export class LoadsOfRun implements Value {
  constructor(
    public isEveryFile: boolean,
    public isAnyFileTakenOut: boolean,
    readonly filesTakenOut: Inline<Pinned<Vec<FileId>>>,
    readonly filesChangedOnDisk: Inline<Pinned<Vec<FileId>>>,
    readonly filesCopiedUnderQueries: Inline<Pinned<Vec<FileId>>>,
    readonly libraryModulesThatEntriesMayAnswer: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly whyEveryFile: Inline<Pinned<Vec<[FileId, WhyEveryFile, u32]>>>,
  ) {}

  moved(): LoadsOfRun {
    return new LoadsOfRun(
      this.isEveryFile,
      this.isAnyFileTakenOut,
      this.filesTakenOut.moved(),
      this.filesChangedOnDisk.moved(),
      this.filesCopiedUnderQueries.moved(),
      this.libraryModulesThatEntriesMayAnswer.moved(),
      this.whyEveryFile.moved(),
    );
  }

  static default(): Pinned<LoadsOfRun> {
    "use inline";
    return new LoadsOfRun(
      /* isEveryFile */ false,
      /* isAnyFileTakenOut */ false,
      /* filesTakenOut */ new Vec<u32>(),
      /* filesChangedOnDisk */ new Vec<u32>(),
      /* filesCopiedUnderQueries */ new Vec<u32>(),
      /* libraryModulesThatEntriesMayAnswer */ new Vec<RuntimeModule>(),
      new Vec<[u32, WhyEveryFile, u32]>(),
    );
  }

  readsFilesFromDisk(this: Pinned<LoadsOfRun>): boolean {
    "use inline";
    return (
      this.isEveryFile ||
      this.filesTakenOut.length !== 0 ||
      this.filesChangedOnDisk.length !== 0 ||
      this.filesCopiedUnderQueries.length !== 0
    );
  }
}

function addFilesOfKey(files: Files, file: FileId, key: FileOfKey, found: Pinned<Vec<FileId>>): void {
  if (key.kind === FileOfKeyKind.Path) {
    const path = key.value;
    const filesPath = files.atoms.bytes(path);
    if (isAbsolute(filesPath)) {
      const filesFromNative = files.byPath.get(fromNative(filesPath).bytes());
      if (filesFromNative !== null) found.push(filesFromNative);
      return;
    }
    return;
  }
  const site = key.value;
  const compiledModule = filesCompiled(files, file);
  const answers: Lasting<CodeAnswer[]> = compiledModule !== null ? compiledModule.codeAnswers : [];
  const codeAnswer: CodeAnswer | null = site < answers.length ? answers[site] : null;
  if (codeAnswer !== null && codeAnswer.kind === CodeAnswerKind.File) {
    const named = codeAnswer.value;
    found.push(named);
    return;
  }
  if (codeAnswer !== null && codeAnswer.kind === CodeAnswerKind.Computed && codeAnswer.value.kind === ComputedTargetsKind.Modules) {
    const named = codeAnswer.value.files;
    found.add(named);
    return;
  }
  if (codeAnswer !== null && codeAnswer.kind === CodeAnswerKind.Computed && codeAnswer.value.kind === ComputedTargetsKind.All) return;
}

function readTextOfRun(files: Files, file: FileId, text: TextOfRun): Pinned<Buf> | null {
  let buf: Pinned<Buf>;
  switch (text.kind) {
    case TextOfRunKind.Text: {
      const text2 = text.value;
      buf = Buf.of(files.atoms.bytes(text2));
      break;
    }
    case TextOfRunKind.PathOfSite: {
      const site = text.value;
      const compiledModule = filesCompiled(files, file);
      const answers: Lasting<CodeAnswer[]> = compiledModule !== null ? compiledModule.codeAnswers : [];
      const codeAnswer: CodeAnswer | null = site < answers.length ? answers[site] : null;
      if (!(codeAnswer !== null && codeAnswer.kind === CodeAnswerKind.File)) return null;
      const named = codeAnswer.value;
      buf = Buf.of(files.module(named).path.pretty);
      break;
    }
    case TextOfRunKind.Dirname: {
      const textOfRun = readTextOfRun(files, file, text.value.value);
      if (textOfRun === null) return null;
      buf = Buf.of(parentDirectory(textOfRun.bytes()));
      break;
    }
    case TextOfRunKind.Concatenation: {
      const parts = text.value;
      const [first, second] = parts.value;
      const whole = readTextOfRun(files, file, first);
      if (whole === null) return null;
      const textOfRun = readTextOfRun(files, file, second);
      if (textOfRun === null) return null;
      whole.add(textOfRun.bytes());
      buf = whole;
      break;
    }
    case TextOfRunKind.Separator:
      buf = Buf.ofText("/");
      break;
  }
  return buf;
}

export function addPathsReadUnderQueries(
  files: Files,
  file: FileId,
  loads: Pinned<LoadsOfFile>,
  paths: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
): void {
  "use inline";
  const all = loads.pathsInFrontOfQueries.all();
  for (const [text] of all) {
    addPathsWithQuery(files, file, text, paths);
  }
}

export function collectLoadsOfRun(files: Files, options: Pinned<Options>): Pinned<LoadsOfRun> {
  const run = LoadsOfRun.default();
  const changed = ChangedOnDisk.default();
  const keysStored = pinned(new Vec<[u32, u32 | null]>());
  let isAnyKeyStored: boolean = false;
  const mockedByFactoriesThatMayWait = pinned(new Vec<u32>());
  for (const file of files.codeGraph.compiledFiles) {
    const source = parsedSource(files, file);
    if (source === null) {
      run.isEveryFile = true;
      run.isAnyFileTakenOut = true;
      continue;
    }
    const loads = source.ofRun.loads;
    for (const key of loads.filesTakenOut.all()) addFilesOfKey(files, file, key, run.filesTakenOut);
    for (const site of loads.sitesMockedByFactoriesThatMayWait.all()) {
      addFilesOfKey(files, file, { kind: FileOfKeyKind.Site, value: site }, mockedByFactoriesThatMayWait);
    }
    const all = loads.partsOfKeysTakenOut.all();
    for (const [start, end] of all) {
      const filesStart = files.atoms.bytes(start);
      const end2 = end !== null ? files.atoms.bytes(end) : null;
      const start2 =
        filesStart.length >= 1 && filesStart[0] === ch(".")
          ? pinned(writeWholeStart(parentDirectory(files.module(file).path.pretty), filesStart))
          : pinned(Buf.of(filesStart));
      const start3 = start2.bytes();
      const fits = (it: FileId): boolean => {
        const path = files.module(it).path.pretty;
        if (end2 !== null) return path.length >= start3.length + end2.length && startsWith(path, start3) && endsWith(path, end2);
        return isSame(path, start3);
      };
      for (const compiledFile of files.codeGraph.compiledFiles) {
        if (!fits(compiledFile)) continue;
        run.filesTakenOut.push(compiledFile);
      }
    }
    let unreadStart: u32 | null = null;
    const textOfRuns = loads.startsOfKeysTakenOut.all();
    for (const [start, at] of textOfRuns) {
      const start2 = readTextOfRun(files, file, start);
      if (start2 !== null && isAbsolute(start2.bytes())) {
        const below = (it: FileId): boolean => startsWith(files.module(it).path.pretty, start2.bytes());
        for (const compiledFile of files.codeGraph.compiledFiles) {
          if (!below(compiledFile)) continue;
          run.filesTakenOut.push(compiledFile);
        }
      } else {
        unreadStart = unreadStart ?? at;
      }
    }
    const unreadStart2: [WhyEveryFile, u32] | null = unreadStart !== null ? [WhyEveryFile.TakesOutUnderUnknownKey, unreadStart] : null;
    let underQuery: u32 | null = loads.namesFileWithQuery;
    const loadsAll = loads.pathsInFrontOfQueries.all();
    for (const [text, at] of loadsAll) {
      const copied = findFileInFrontOfQuery(files, file, text);
      if (copied !== null && filesIsCompiled(files, copied)) run.filesCopiedUnderQueries.push(copied);
      else underQuery = underQuery !== null ? Math.min(underQuery, at) : at;
    }
    const underQuery2: [WhyEveryFile, u32] | null = underQuery !== null ? [WhyEveryFile.LoadsFileUnderQuery, underQuery] : null;
    const takesAnyFileOut = loads.takesAnyFileOut;
    const whyEveryFiles: Lasting<[WhyEveryFile, u32][]> = takesAnyFileOut !== null ? [takesAnyFileOut] : [];
    const whyEveryFiles2: Lasting<[WhyEveryFile, u32][]> = unreadStart2 !== null ? [unreadStart2] : [];
    const whyEveryFiles3: Lasting<[WhyEveryFile, u32][]> = underQuery2 !== null ? [underQuery2] : [];
    for (const whyEveryFile of whyEveryFiles) run.whyEveryFile.push([file, whyEveryFile[0], whyEveryFile[1]]);
    for (const item of whyEveryFiles2) run.whyEveryFile.push([file, item[0], item[1]]);
    for (const item of whyEveryFiles3) run.whyEveryFile.push([file, item[0], item[1]]);
    keysStored.add(loads.startsOfKeysStored.all());
    isAnyKeyStored ||= loads.storesUnderKeyNobodyReads;
    changed.lookAtChangedPaths(files, options.code.workingDirectory.bytes(), file);
  }
  run.isEveryFile ||= run.whyEveryFile.length !== 0;
  const whyEveryFiles = run.whyEveryFile.all();
  run.isAnyFileTakenOut ||= whyEveryFiles.some(x => whyEveryFileTakesFilesOut(x[1]));
  sharedSortUnstableByKey<[FileId, WhyEveryFile, u32], [FileId, u32]>(
    run.whyEveryFile.all(),
    given => {
      const file = given[0];
      return [file, given[2]];
    },
    fileIdAndU32CmpOrd2,
  );
  sharedSortUnstable<FileId>(mockedByFactoriesThatMayWait.all(), u32Cmp);
  mockedByFactoriesThatMayWait.dedup((x, y) => x === y);
  const behindFactories = pinned(findFilesTakenOutBehindFactories(files, mockedByFactoriesThatMayWait.all()));
  sayFilesTakenOutBehindFactories(behindFactories.length);
  run.filesTakenOut.add(behindFactories.all());
  run.filesTakenOut.retain(given => filesIsCompiled(files, given));
  sharedSortUnstable<FileId>(run.filesTakenOut.all(), u32Cmp);
  run.filesTakenOut.dedup((x, y) => x === y);
  sharedSortUnstable<FileId>(run.filesCopiedUnderQueries.all(), u32Cmp);
  run.filesCopiedUnderQueries.dedup((x, y) => x === y);
  run.filesChangedOnDisk.become(changed.findFiles(files));
  run.libraryModulesThatEntriesMayAnswer.become(findLibraryModulesThatEntriesMayAnswer(files.atoms, keysStored.all(), isAnyKeyStored));
  const runWhyEveryFiles = run.whyEveryFile.all();
  for (const [file, why] of runWhyEveryFiles) sayWhyEveryFile(files.module(file).path.pretty, whyEveryFileDescribe(why));
  const changed2 = mappedList<u32, Bytes>(run.filesChangedOnDisk.all(), item => files.module(item).path.pretty);
  sharedSortUnstable4(changed2.all());
  changed2.dedup((x, y) => isSame(x, y));
  for (const name of changed2.all()) sayFileChangedOnDisk(name);
  sayEntriesMayAnswer(run.libraryModulesThatEntriesMayAnswer.length);
  return run;
}

export function warnWhereEveryFileMayLoadAgain(
  diagnostics: Pinned<Diagnostics>,
  view: ProgramView,
  loads: Pinned<LoadsOfRun>,
  leftOut: Lasting<FileId[]>,
): void {
  const all = loads.whyEveryFile.all();
  for (const [file, why, at] of all) {
    const sentence = whyEveryFileNotice(why);
    if (sentence === null) continue;
    if (!(searchBy(leftOut, x => fileIdCmp(x, file)) instanceof ThrownUsize)) continue;
    const span: Span = new Span(file, at, at);
    diagnostics.add(view, DiagnosticsDiagnostic.new(CodesCode.EveryFileMayLoadAgain, span, [sentence]));
  }
}
