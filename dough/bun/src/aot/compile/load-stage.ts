"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText } from "../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { ThrownUsize, allFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Pooled, beginOnce, endOnce } from "../../../rust/threads.ts";
import { Pulled, Vec, chunkByList, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, ch, letters, subarray } from "dough";
import { BuiltinNames } from "../builtins/names.ts";
import type { ResolvedBuiltins } from "../builtins/resolve.ts";
import { NATIVES } from "../builtins/resolve/runtime-dialect.ts";
import { isPathResolver } from "../builtins/table/by-name.ts";
import { CodeOfWorkers, LoadedBuild, LoadedProject, buildBesideRunner, buildParallelRunner, buildStopIfErrors } from "../compile.ts";
import { describeExcludedNames, findGuessedFiles } from "./guessed-workers.ts";
import type { Build } from "./lower-stage.ts";
import { ReachWhileLoading } from "./runtime-reach/while-loading.ts";
import { DiagnosticsDiagnostic, LoadMessages, ProgramView, Span } from "../diagnostics.ts";
import type { Diagnostics } from "../diagnostics/front-end.ts";
import { IgnoreCommentOptions } from "../diagnostics/ignore-comments.ts";
import { type EntryPointPaths, entryPointPathsCmp } from "./paths.ts";
import { CodesCode, codeMessage_VecU8 } from "../diagnostic-codes.ts";
import { InternalError, ThrownInternalError } from "../diagnostics/shared.ts";
import type { Options } from "../options.ts";
import { runBeside_ResultFrozenSourcesInternalErrorResultLoadedkxk1v9 } from "../link/beside.ts";
import { ContentsInput, type ProgramContents, collectProgramContents } from "../load/contents.ts";
import {
  EntryPointFinder,
  FinderInput,
  type FoundEntryPoint,
  type NameLeftOut,
  type NameOfLoad,
  findNamedWorkers,
} from "../load/contents/entry-points.ts";
import { sourcePathOf } from "../load/contents/worker-entries.ts";
import { LoadHostAsCodeHost, RuntimeHostAsCodeHost } from "../load/disk-delegation.ts";
import { ProgramFacts, createApplicationFoldInputs, createRuntimeFoldInputs } from "../load/fold-inputs.ts";
import { type FileLeftOutByPattern, LoadHost, LoadHostInput, createDisk } from "../load/host.ts";
import { countFolders, spellWithOtherLevels } from "../load/module-paths.ts";
import { firstErrorOf, warnInsteadOfErrors } from "../load/plugin-modules.ts";
import { PerProject, PerProject2, ProjectId } from "../load/project.ts";
import { RuntimeHost } from "../load/runtime-host.ts";
import { RuntimeModules } from "../load/runtime-modules.ts";
import {
  FurtherLibraryCode,
  type RuntimeRoots,
  StartOfRun,
  builtinsUsedAtStart,
  collectRuntimeRoots,
  mayInterpretFiles,
} from "../load/runtime-roots.ts";
import { type Sources, mayEvaluateText, parsedSource } from "../load/sources.ts";
import { FreezeInput, type FrozenSources, checkUniquePathsAcrossProjects, freezeSources } from "../load/sources/freeze.ts";
import { asksForOriginalBesideMock } from "../modules/test-replacements.ts";
import { StepClock } from "../statistics.ts";
import { Archive, type Manifest, VIRTUAL_ROOT } from "../../builtin-sources/index.ts";
import { bytes } from "../../bun-core/fmt.ts";
import { BuiltinId, RuntimeModule, runtimeModuleFromRegistryId } from "../../codegen/aot-builtin-ids.ts";
import { canonicalId, findName, global, members } from "../../codegen/aot-builtin-table.ts";
import { Stage, ThrownLimitsStage } from "../../codegen/aot-schema-interface.ts";
import { vecVecU8Default } from "../../common/answers.ts";
import { OfBuf, OfBytes4 } from "../../common/manuals.ts";
import { dropDisk } from "../../common/members.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { Written } from "../../model/aot/table.ts";
import { Send } from "../../model/core/marker.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { DependencyTypeErrors, EXPLAIN_SET_TEXT } from "../../options-types/aot-options.ts";
import { Interner, KNOWN_type } from "../../sema/atom.ts";
import { BindingTag, CommonJsVariable } from "../../sema/bind/runtime.ts";
import { FileOrigin } from "../../sema/check/aot/diagnostic-effect.ts";
import { CompileRequest, type EntryPoints, EntryPointsKind, type LoadedProgram, ThrownLoadFailure } from "../../sema/driver/compile.ts";
import { loadProgram } from "../../sema/driver/compile/load.ts";
import type { Disk } from "../../sema/driver/host.ts";
import { ChosenThreads, fitThreadsToSources } from "../../sema/driver/index.ts";
import { ConstantKind, FoldedValueKind, getValueOfConstant, getValueOfFoldedValue } from "../../sema/fold.ts";
import type { FoldInputs } from "../../sema/fold/define-trie.ts";
import { type ExprId, ExprKindTag, exprIdFrom, exprIdSome, fileInImportAttribute, fileInNamePos } from "../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../sema/hir/expr-flags.ts";
import { ImportSiteKindTag, type ImportSpecifier, ImportSpecifierKind, importSiteKindLoadsModule } from "../../sema/import-sites.ts";
import { isLoadFoundLate } from "../../sema/import-sites/call-sites.ts";
import { findMadeRequiresThatGoOutOfSight } from "../../sema/import-sites/made-requires.ts";
import { type NodeData, NodeDataKind } from "../../sema/node.ts";
import { type FileId, type Files, fileIdCmp } from "../../sema/program.ts";
import {
  CodeAnswerKind,
  type CodeView,
  type EntryPointsFound,
  filesAnalysis,
  filesCompiled,
  filesFileName,
} from "../../sema/program/code-graph.ts";
import { mayNameTypeAtRunTime } from "../../sema/program/code-imports.ts";
import { CodeOptions } from "../../sema/resolve/code/options.ts";
import { Session } from "../../sema/session.ts";
import { sharedSortUnstable } from "../../sema/util.ts";
import { GuardedBy } from "../../threading/guarded.ts";

const DOESN_T_SAY: Bytes = letters(
  "\" doesn't say whether it's CommonJS or an ES module, so whichever load gets to it first decides, and nothing says when this one runs. Write `export {}` or `module.exports = {}` in that file",
);

const A_PATH_THAT: Bytes = letters(
  "A path that isn't a constant never finds a file whose name begins with a dot. Import it by a constant path",
);

const ONLY_AT_THE: Bytes = letters("only at the depth of the disk does the code of a Worker lead to ");

const WRITE_THE_EXTENSION: Bytes = letters('Write the extension (`./${lang}.json`) or `with: { type: "json" }` to embed them');

class DiskAsSend extends Send {
  constructor(readonly it: Pinned<Disk>) {
    super();
  }
}

const MAX_ASSET_READERS: usize = 64;

function startAssetReaders(
  scope: Pinned<Vec<(a: Pooled) => void>> | null,
  host: Pinned<LoadHost>,
  paths: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>,
  count: usize,
): void {
  if (count === 0) return;
  const f = (): void => {
    startAssetReaders(scope, host, paths, count - 1);
    for (;;) {
      const made = paths.lock();
      let path: Pinned<Buf> | null;
      try {
        path = made.unsynchronizedValue.length > 0 ? made.unsynchronizedValue.pop() : null;
      } finally {
        made.drop();
      }
      if (path === null) return;
      host.readInBackground(path.bytes());
    }
  };
  f();
}

const NAMES_SPELLED: usize = 5;

function spellFirstNames(host: Pinned<LoadHost>, paths: Pulled<Bytes>): Buf {
  const count = paths.left();
  const spelled = pinned(new Vec<Bytes>());
  let count2 = 0;
  while (count2 < NAMES_SPELLED) {
    if (!paths.has()) break;
    const item = paths.take();
    count2++;
    spelled.push(host.displayPathOf(item));
  }
  const list = pinned(new Buf());
  let isFirst = true;
  for (const item of spelled.all()) {
    if (!isFirst) list.addShort(0x202cn, 2);
    isFirst = false;
    list.add(item);
  }
  if (count > spelled.length) {
    list.addText(` and ${count - spelled.length} more`);
  }
  return list.moved();
}

function warnAboutTypedFiles(diagnostics: Pinned<Diagnostics>, view: ProgramView, host: Pinned<LoadHost>): void {
  const files = view.files();
  const taken = pinned(host.getFilesTakenByTypes());
  if (taken.length === 0) return;
  for (const file of files.codeGraph.compiledFiles) {
    const analysis = filesAnalysis(files, file);
    const hir = files.hir(file);
    const atoms = files.atoms;
    const folder = host.directoryOf(filesFileName(files, file));
    for (const site of analysis.importSites) {
      if (!importSiteKindLoadsModule(site.kind)) continue;
      const attributes = exprIdSome(site.attributes);
      const writtenType = attributes !== null ? fileInImportAttribute(hir, attributes, KNOWN_type) : null;
      if (writtenType === null) continue;
      for (const written of analysis.alternativesOf(site.specifier)) {
        if (written.kind !== ImportSpecifierKind.Pattern) continue;
        const { prefix, suffix } = written;
        const all = cowDeref_U8s(folder);
        const writtenAt = atoms.bytes(prefix);
        const atomsWrittenAt = atoms.bytes(suffix);
        const writtenAt2 = atoms.bytes(writtenType);
        const start = partitionPoint(taken.room, 0, taken.length, it => {
          const writtenAt3 = it.writtenAt();
          return (
            (orderOfBytes(writtenAt3[0], all) ||
              orderOfBytes(writtenAt3[1], writtenAt) ||
              orderOfBytes(writtenAt3[2], atomsWrittenAt) ||
              orderOfBytes(writtenAt3[3], writtenAt2)) < 0
          );
        });
        const length = partitionPoint(taken.room, start, taken.length, it => {
          const writtenAt3 = it.writtenAt();
          return (
            isSame(writtenAt3[0], all) &&
            isSame(writtenAt3[1], writtenAt) &&
            isSame(writtenAt3[2], atomsWrittenAt) &&
            isSame(writtenAt3[3], writtenAt2)
          );
        });
        const ofSite = subarray(taken.room, start, start + length);
        if (ofSite.length === 0) continue;
        let sum: usize = 0;
        for (const item of ofSite) sum += host.sizeOfEmbeddedText(item.path.bytes());
        const size = bytes(sum);
        const ofSiteCount = ofSite.length;
        const count = ofSiteCount === 1 ? `1 file (${displayed(size)})` : `${ofSiteCount} files (${displayed(size)})`;
        const list = pinned(
          spellFirstNames(
            host,
            new Pulled<Bytes>(
              [],
              (function* (): Generator<Bytes> {
                for (const item of ofSite) yield item.path.bytes();
              })(),
            ),
          ),
        );
        const node: NodeData = { kind: NodeDataKind.Expr, value: site.specifierNode };
        const span = Span.ofNode(hir, file, node);
        const arguments_ = atoms.bytes(writtenType);
        diagnostics.add(view, DiagnosticsDiagnostic.new(CodesCode.FilesTakenByType, span, [bytesOf(count), arguments_, list.bytes()]));
      }
    }
  }
}

function warnOfFilesLeftOutByPatterns(diagnostics: Pinned<Diagnostics>, view: ProgramView, host: Pinned<LoadHost>): void {
  const files = view.files();
  const leftOut = pinned(host.getFilesLeftOutByPatterns());
  if (leftOut.length === 0) return;
  const all = files.codeGraph.compiledFiles;
  const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (const item of all) {
    const value = filesFileName(files, item);
    set.insert(value);
  }
  leftOut.retain(it => !set.has(it.path.bytes()));
  for (const file of files.codeGraph.compiledFiles) {
    if (leftOut.length === 0) continue;
    const analysis = filesAnalysis(files, file);
    const atoms = files.atoms;
    const folder = host.directoryOf(filesFileName(files, file));
    const leftOutBy = (written: ImportSpecifier): Lasting<FileLeftOutByPattern[]> => {
      if (written.kind !== ImportSpecifierKind.Pattern) return subarray(leftOut.room, 0, 0);
      const { prefix, suffix } = written;
      const all = cowDeref_U8s(folder);
      const writtenAt = atoms.bytes(prefix);
      const atomsWrittenAt = atoms.bytes(suffix);
      const start = partitionPoint(leftOut.room, 0, leftOut.length, it => {
        const writtenAt2 = it.writtenAt();
        return (
          (orderOfBytes(writtenAt2[0], all) || orderOfBytes(writtenAt2[1], writtenAt) || orderOfBytes(writtenAt2[2], atomsWrittenAt)) < 0
        );
      });
      const length = partitionPoint(leftOut.room, start, leftOut.length, it => {
        const writtenAt2 = it.writtenAt();
        return isSame(writtenAt2[0], all) && isSame(writtenAt2[1], writtenAt) && isSame(writtenAt2[2], atomsWrittenAt);
      });
      return subarray(leftOut.room, start, start + length);
    };
    for (const site of analysis.importSites) {
      if (!importSiteKindLoadsModule(site.kind)) continue;
      for (const item of analysis.alternativesOf(site.specifier)) {
        const ofPattern = leftOutBy(item);
        const data = partitionPoint(ofPattern, 0, ofPattern.length, it => !it.beginsWithDot);
        const data2 = subarray(ofPattern, 0, data);
        const withDot = subarray(ofPattern, data);
        const fileLeftOutByPatterns: Lasting<Lasting<FileLeftOutByPattern[]>[]> = [data2, withDot];
        const bytess: Lasting<Bytes[]> = [CURES[0], CURES[1]];
        for (let i = 0; i < 2; i++) {
          const leftOut = fileLeftOutByPatterns[i];
          const cure = bytess[i];
          if (leftOut.length === 0) continue;
          const list = pinned(
            spellFirstNames(
              host,
              new Pulled<Bytes>(
                [],
                (function* (): Generator<Bytes> {
                  for (const item of leftOut) yield item.path.bytes();
                })(),
              ),
            ),
          );
          const node: NodeData = { kind: NodeDataKind.Expr, value: site.specifierNode };
          const span = Span.ofNode(files.hir(file), file, node);
          diagnostics.add(view, DiagnosticsDiagnostic.new(CodesCode.FilesLeftOutByPattern, span, [list.bytes(), cure]));
        }
      }
    }
  }
}

const CURES: [Bytes, Bytes] = [WRITE_THE_EXTENSION, A_PATH_THAT];

function warnOfGuessesLeftOut(diagnostics: Pinned<Diagnostics>, view: ProgramView, host: Pinned<LoadHost>): void {
  const fileWhoseLoaderDecidesItsKind = host.getGuessesLeftOut();
  if (fileWhoseLoaderDecidesItsKind === undefined) return;
  const why =
    fileWhoseLoaderDecidesItsKind !== null
      ? pinned(concat(letters('"'), host.displayPathOf(fileWhoseLoaderDecidesItsKind.bytes()), DOESN_T_SAY))
      : pinned(
          Buf.ofText(
            "The build only brings such files along if nothing more hangs on them: no path in the program that it can't work out other than this kind, no TypeScript among them to check, none above the folders that the executable holds. Add the files as entry points",
          ),
        );
  const files = view.files();
  const all = files.codeGraph.compiledFiles;
  const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (const item of all) {
    const value = filesFileName(files, item);
    set.insert(value);
  }
  for (const file of files.codeGraph.compiledFiles) {
    const folder = host.directoryOf(filesFileName(files, file));
    const isHeld = (name: Bytes): boolean => {
      const found = host.findFileThatRequireFinds(cowDeref_U8s(folder), name);
      if (found === null) return false;
      return set.has(found.bytes());
    };
    const namesFromDataFiles = filesAnalysis(files, file).namesFromDataFiles;
    const guessed = pinned(new Vec<[u32, u32]>());
    for (const namesFromDataFile of namesFromDataFiles) {
      if (!(namesFromDataFile[2] && !isHeld(files.atoms.bytes(namesFromDataFile[0])))) continue;
      guessed.push([namesFromDataFile[1], namesFromDataFile[0]]);
    }
    for (const ofSite of chunkByList(guessed.all(), (one, next) => one[0] === next[0])) {
      const names = pinned(new Vec<Bytes>());
      names.reserve(ofSite.length);
      for (const item of ofSite) names.push(files.atoms.bytes(item[1]));
      const span = Span.ofNode(files.hir(file), file, { kind: NodeDataKind.Expr, value: ofSite[0][0] });
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const name of names.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(name);
      }
      const warning = DiagnosticsDiagnostic.new(CodesCode.FilesLeftOutByPattern, span, [buf.bytes(), why.bytes()]);
      diagnostics.add(view, warning);
    }
  }
}

function warnOfNamesUnreadAtLoadsFoundLate(diagnostics: Pinned<Diagnostics>, view: ProgramView): void {
  const files = view.files();
  for (const file of files.codeGraph.compiledFiles) {
    const analysis = filesAnalysis(files, file);
    const hir = files.hir(file);
    for (const site of analysis.importSites) {
      const kind = site.kind;
      if (!(kind.kind === ImportSiteKindTag.Require || kind.kind === ImportSiteKindTag.RequireResolve)) continue;
      const call = kind.value;
      if (
        analysis.alternativesOf(site.specifier).some(x => x.kind === ImportSpecifierKind.Unknown) &&
        isLoadFoundLate(hir, files.bound(file), analysis.decisions, call)
      ) {
        const span = Span.ofNode(hir, file, { kind: NodeDataKind.Expr, value: site.specifierNode });
        diagnostics.add(view, DiagnosticsDiagnostic.new(CodesCode.ModuleMayBeNamedAtRunTime, span, []));
      }
    }
  }
}

function warnOfTypesUnreadAtRequires(diagnostics: Pinned<Diagnostics>, view: ProgramView): void {
  const files = view.files();
  for (const file of files.codeGraph.compiledFiles) {
    const analysis = filesAnalysis(files, file);
    const hir = files.hir(file);
    for (const site of analysis.importSites) {
      if (site.specifier.kind === ImportSpecifierKind.Constant && mayNameTypeAtRunTime(hir, files.bound(file), analysis.decisions, site)) {
        const span = Span.ofNode(hir, file, { kind: NodeDataKind.Expr, value: site.specifierNode });
        diagnostics.add(view, DiagnosticsDiagnostic.new(CodesCode.RequiredTypeIsNotRead, span, []));
      }
    }
  }
}

function warnOfFoldersUnreadAtResolves(diagnostics: Pinned<Diagnostics>, view: ProgramView, host: Pinned<LoadHost>): void {
  const files = view.files();
  for (const file of files.codeGraph.compiledFiles) {
    for (const options of filesAnalysis(files, file).optionsOfResolvesWithUnreadFolders) {
      const span = Span.ofNode(files.hir(file), file, { kind: NodeDataKind.Expr, value: options });
      diagnostics.add(view, DiagnosticsDiagnostic.new(CodesCode.FoldersOfResolveAreNotRead, span, []));
    }
  }
  const noted = pinned(host.getResolvesWhoseFoldersBringNothing());
  if (noted.length === 0) return;
  const compiledFiles = files.codeGraph.compiledFiles;
  const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (const compiledFile of compiledFiles) {
    const value = filesFileName(files, compiledFile);
    set.insert(value);
  }
  for (const resolve of noted.all()) {
    const found = resolve.foundBySearchThatGoesOnAbove;
    if (resolve.isFoundInListedFoldersAlone) {
      if (set.has(found.bytes())) continue;
    }
    const file = files.byPath.get(resolve.file.bytes());
    if (file !== null) {
      const span = Span.ofNode(files.hir(file), file, { kind: NodeDataKind.Expr, value: resolve.writtenAt });
      diagnostics.add(view, DiagnosticsDiagnostic.new(CodesCode.SearchGoesOnAboveListedFolder, span, [host.displayPathOf(found.bytes())]));
    }
  }
}

/** `Bun.resolveSync()`, `Bun.resolve()` and `import.meta.resolveSync()` embed nothing, so they find only what something else has embedded. */
function findResolvesThatMiss(view: ProgramView, host: Pinned<LoadHost>): Vec<Pinned<DiagnosticsDiagnostic>> {
  const warnings = pinned(new Vec<Pinned<DiagnosticsDiagnostic>>());
  const files = view.files();
  const all = files.codeGraph.compiledFiles;
  const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (const item of all) {
    const value = filesFileName(files, item);
    set.insert(value);
  }
  for (const file of files.codeGraph.compiledFiles) {
    const analysis = filesAnalysis(files, file);
    const hir = files.hir(file);
    const source = parsedSource(files, file);
    if (source === null) continue;
    const memberOf2 = (expression: ExprId): [ExprId, Bytes] | null => {
      const key = fileInMemberKey(hir, expression);
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const object = key[0];
        const name = getValueOfMemberKey(key[1]);
        return [fileInSkipTypeAssertions(hir, object), files.atoms.bytes(name)];
      }
      return null;
    };
    const isImportMeta = (it: ExprId): boolean => {
      if (hir.exprs[it].kind.kind === ExprKindTag.ImportMeta) return true;
      return false;
    };
    const takesFolder = (callee: ExprId): boolean => {
      const named = source.builtins.builtinOfExpression(callee);
      return named !== null && isPathResolver(named);
    };
    const isResolver = (callee: ExprId): boolean => {
      if (takesFolder(callee)) return true;
      const member = memberOf2(callee);
      return member !== null && isText(member[1], "resolveSync") && isImportMeta(member[0]);
    };
    const isOwnFolder = (folder: ExprId): boolean => {
      const folder2 = fileInSkipTypeAssertions(hir, folder);
      const member = memberOf2(folder2);
      if (member !== null) {
        const [object, name] = member;
        if (
          isImportMeta(object) &&
          (isSame(name, letters("dir")) ||
            isSame(name, letters("dirname")) ||
            isSame(name, letters("path")) ||
            isSame(name, letters("filename")) ||
            isSame(name, letters("url")))
        ) {
          return true;
        }
      }
      const binding = files.bound(file).binding(folder2);
      return (
        binding.kind === BindingTag.CommonJs && (binding.value === CommonJsVariable.Dirname || binding.value === CommonJsVariable.Filename)
      );
    };
    const end = hir.exprs.length;
    for (let expression = 0; expression < end; expression++) {
      const kind = hir.exprs[expression].kind;
      if (kind.kind !== ExprKindTag.Call) continue;
      const call = kind.value;
      if (analysis.decisions.isDeadExpr(expression)) continue;
      const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [from, to] = range;
      const vec = pinned(new Vec<u32>());
      vec.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) vec.push(exprIdFrom(ids[i]));
      let given = vec;
      const member = memberOf2(callee);
      let resolver: ExprId;
      done: {
        if (member !== null && isText(member[1], "call")) {
          const object = member[0];
          if (isResolver(object) && given.length !== 0) {
            given.remove(0);
            resolver = object;
            break done;
          }
        }
        done2: {
          if (member !== null && isText(member[1], "apply")) {
            const object = member[0];
            if (isResolver(object) && given.length > 1) {
              const kind = hir.exprs[fileInSkipTypeAssertions(hir, given.room[1])].kind;
              if (kind.kind === ExprKindTag.Array) {
                const listed = kind.value;
                const range = listed.range();
                const ids = hir.ids;
                const [rangeFrom, to] = range;
                const vec = pinned(new Vec<u32>());
                vec.reserve(Math.max(to - rangeFrom, 0));
                for (let i = rangeFrom; i < to; i++) vec.push(exprIdFrom(ids[i]));
                given = vec;
              } else {
                given = vecOf([given.room[1]]);
              }
              resolver = object;
              break done2;
            }
          }
          if (isResolver(callee)) resolver = callee;
          else continue;
        }
      }
      if (given.length === 0) continue;
      const path = given.room[0];
      const span = Span.ofNode(hir, file, { kind: NodeDataKind.Expr, value: path });
      const constant = analysis.decisions.constant(hir, path);
      if (!(
        (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
        (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
      )) {
        continue;
      }
      const name = getValueOfConstant(getValueOfFoldedValue(constant));
      if (takesFolder(resolver) && !(1 < given.length && isOwnFolder(given.room[1]))) continue;
      const folder = host.directoryOf(filesFileName(files, file));
      const found = host.findFileThatRequireFinds(cowDeref_U8s(folder), files.atoms.bytes(name));
      if (found !== null) {
        const buf = !set.has(found.bytes()) ? found : null;
        if (buf !== null) {
          warnings.push(DiagnosticsDiagnostic.new(CodesCode.ResolvedFileNotEmbedded, span, [host.displayPathOf(buf.bytes())]));
        }
      }
    }
  }
  return warnings.moved();
}

function warnOfMadeRequiresThatGoOutOfSight(diagnostics: Pinned<Diagnostics>, view: ProgramView): void {
  const files = view.files();
  for (const file of files.codeGraph.compiledFiles) {
    const analysis = filesAnalysis(files, file);
    const hir = files.hir(file);
    const namesModuleOfMaker = (specifier: ImportSpecifier): boolean => {
      if (specifier.kind === ImportSpecifierKind.Constant) {
        const name = specifier.value;
        const bytes = files.atoms.bytes(name);
        if (isText(bytes, "module") || isText(bytes, "node:module")) return true;
      }
      return false;
    };
    if (!analysis.importSites.some(x => namesModuleOfMaker(x.specifier))) continue;
    const decisions = analysis.decisions;
    for (const made of findMadeRequiresThatGoOutOfSight(hir, files.bound(file), decisions).all()) {
      const span = Span.ofNode(hir, file, { kind: NodeDataKind.Expr, value: made });
      diagnostics.add(view, DiagnosticsDiagnostic.new(CodesCode.MadeRequireGoesOutOfSight, span, []));
    }
  }
}

function readAssets(scope: Pinned<Vec<(a: Pooled) => void>> | null, host: Pinned<LoadHost>): void {
  "use inline";
  const paths = pinned(host.getBackgroundReads());
  const count = Math.min(paths.length, MAX_ASSET_READERS);
  startAssetReaders(scope, host, GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(paths), count);
}

/** The engine reports a construction at the last name of its callee, or at `new`. */
function findWorkerPositions(files: Files, sources: Pinned<Sources>, workers: Lasting<[FileId, ExprId][]>): Vec<[Pinned<Buf>, u32]> {
  const places = pinned(new Vec<[Pinned<Buf>, u32]>());
  for (const [file, start] of workers) {
    const hir = files.hir(file);
    const kind = hir.exprs[start].kind;
    if (kind.kind !== ExprKindTag.New) continue;
    const call = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const kind2 = hir.exprs[callee].kind;
    const lastName =
      kind2.kind === ExprKindTag.Dot
        ? fileInNamePos(hir, callee)
        : kind2.kind === ExprKindTag.Index
          ? hir.exprs[kind2.index].pos
          : hir.exprs[callee].pos;
    const all: Lasting<u32[]> = [hir.exprs[start].pos, lastName];
    for (const position of all) places.push([Buf.of(sources.diagnosticPath(file)), position]);
  }
  return places.moved();
}

function findUnknownNodeWorkers(files: Files, contents: Pinned<ProgramContents>, namesLeftOut: Bytes): Vec<Pinned<DiagnosticsDiagnostic>> {
  const said = pinned(new Vec<Pinned<DiagnosticsDiagnostic>>());
  for (const file of files.codeGraph.compiledFiles) {
    const source = parsedSource(files, file);
    if (source === null) continue;
    for (const start of source.contents.nodeWorkersOutOfSight.all()) {
      const x = start.at;
      if (x.kind === NodeDataKind.Expr && contents.isFollowedWorker(file, x.value)) continue;
      let code: CodesCode;
      let arguments_: Lasting<Bytes[]>;
      if (start.isToldToEvaluate) {
        code = CodesCode.WorkerTextNotCompiled;
        arguments_ = [];
      } else {
        code = CodesCode.WorkerStartedFromUnknownValue;
        arguments_ = [namesLeftOut];
      }
      const span = Span.ofNode(files.hir(file), file, start.at);
      said.push(DiagnosticsDiagnostic.new(code, span, arguments_));
    }
  }
  return said.moved();
}

function findMissingNodeWorkers(files: Files, contents: Pinned<ProgramContents>): Vec<Pinned<DiagnosticsDiagnostic>> {
  const said = pinned(new Vec<Pinned<DiagnosticsDiagnostic>>());
  for (const file of files.codeGraph.compiledFiles) {
    const source = parsedSource(files, file);
    if (source === null) continue;
    for (const at of source.contents.namedNodeWorkers.all()) {
      if (contents.isFollowedWorker(file, at)) continue;
      const span = Span.ofNode(files.hir(file), file, { kind: NodeDataKind.Expr, value: at });
      said.push(DiagnosticsDiagnostic.new(CodesCode.WorkerStartedFromUnknownValue, span, [NOTHING]));
    }
  }
  return said.moved();
}

function codeOfWorkers(contents: Pinned<ProgramContents>): CodeOfWorkers {
  "use inline";
  const x = contents.handsWorkerConstructorOn || contents.startsWorkerOutOfSight;
  if (!contents.namesWorkerConstructor) return CodeOfWorkers.NoneNamed;
  if ((contents.namesWorkerConstructor as boolean) && x) return CodeOfWorkers.Unseen;
  return CodeOfWorkers.Compiled;
}

function isPathOfModule(modulePath: Bytes, alias: Bytes): boolean {
  const isSameByte = ([held, written]: [u8, u8]): boolean => {
    return held === written || (held === ch("\\") && written === ch("/"));
  };
  if (modulePath.length !== alias.length) return false;
  const count = Math.min(modulePath.length, alias.length);
  return allFrom(0, count, i => isSameByte([modulePath[i], alias[i]]));
}

function collectEntryPointAliases(
  files: Files,
  sources: Pinned<Sources>,
  levelsDuringLoad: usize,
  namesWritten: Pinned<Vec<Pinned<EntryPointPaths>>>,
): [Pinned<Vec<Pinned<EntryPointPaths>>>, Pinned<Vec<Pinned<DiagnosticsDiagnostic>>>] {
  const all = sources.getRootOfExecutable() ?? NOTHING;
  const root = pinned(new Buf());
  root.reserve(all.length);
  for (const item of all) root.push(item === ch("\\") ? ch("/") : item);
  const levels = sources.levelsAboveRoot;
  for (const alias of namesWritten.all()) {
    const name = alias.publicPath;
    alias.publicPath.become(spellWithOtherLevels(root.bytes(), name.bytes(), levelsDuringLoad, levels));
  }
  sharedSortUnstable(namesWritten.all(), entryPointPathsCmp);
  namesWritten.dedup((x, y) => x.equals(y));
  const entryPoints = files.codeGraph.entryPoints;
  const map = pinned(HashMap.default2<Pinned<Buf>, FileId, typeof OfBuf>(OfBuf));
  for (const entryPoint of entryPoints) {
    const k = pinned(sourcePathOf(files.module(entryPoint).path.pretty));
    map.insert(k, entryPoint);
  }
  namesWritten.retain(alias => {
    const name = alias.publicPath.bytes();
    const isNamed = (file: FileId): boolean => isPathOfModule(sources.publicPath(file), name);
    return !files.codeGraph.compiledFiles.some(x => isNamed(x));
  });
  const sameName = (a: Pinned<EntryPointPaths>, b: Pinned<EntryPointPaths>): boolean => isSame(a.publicPath.bytes(), b.publicPath.bytes());
  const chunk = chunkByList(namesWritten.all(), sameName);
  const yes = pinned(new Vec<Lasting<Pinned<EntryPointPaths>[]>>());
  const no = pinned(new Vec<Lasting<Pinned<EntryPointPaths>[]>>());
  for (const item of chunk) {
    if (item.length === 1) yes.push(item);
    else no.push(item);
  }
  const entryPointPathss = no.all();
  const said = pinned(new Vec<Pinned<DiagnosticsDiagnostic>>());
  said.reserve(entryPointPathss.length);
  for (const item of entryPointPathss) {
    const index = 0 as usize;
    const path = item[index].sourcePath;
    const file = map.get(path);
    const first = file !== null ? sources.modulePaths(file).displayPath : path.bytes();
    const index2 = 1 as usize;
    const path2 = item[index2].sourcePath;
    const file2 = map.get(path2);
    const second = file2 !== null ? sources.modulePaths(file2).displayPath : path2.bytes();
    said.push(DiagnosticsDiagnostic.new(CodesCode.WorkerFilesGoByOnePath, null, [item[0].publicPath.bytes(), first, second]));
  }
  const yesEntryPointPathss = yes.all();
  const aliases = pinned(new Vec<Pinned<EntryPointPaths>>());
  for (const part of yesEntryPointPathss) {
    for (const item of part) aliases.push(item.clone());
  }
  aliases.retain(alias => map.has(alias.sourcePath));
  return [aliases, said];
}

function getsAtModuleLoader(files: Files, file: FileId, builtins: Pinned<ResolvedBuiltins>): boolean {
  const is = (id: BuiltinId, other: BuiltinId): boolean => canonicalId(id) === canonicalId(other);
  const holdsObject = (): boolean => {
    const end = files.hir(file).exprs.length;
    const all: Pinned<Vec<ExprId>> = new Vec<u32>();
    all.reserve(end);
    for (let item = 0; item < end; item++) all.push(item);
    let left = all.all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const builtinOfExpression = builtins.builtinOfExpression(left2[0]);
      if (builtinOfExpression === null) continue;
      if (is(builtinOfExpression, BuiltinId.NodeModule)) {
        found = true;
        break;
      }
    }
    return found;
  };
  const handsObjectOn = (): boolean => {
    return builtins.exposed.some(x => is(x, BuiltinId.NodeModule));
  };
  const found = builtins.mentioned.some(item => {
    if (is(item, BuiltinId.NodeModule)) return holdsObject() || handsObjectOn();
    const builtinIds = members(BuiltinId.NodeModule);
    const builtinIds2: Lasting<BuiltinId[]> = [
      BuiltinId.ModuleRequireExtensions,
      BuiltinId.ModuleRequirePrototypeExtensions,
      BuiltinId.NodeModule_extensions,
    ];
    return builtinIds2.some(x => is(item, x)) || (!is(item, BuiltinId.NodeModuleCreateRequire) && builtinIds.some(x => is(item, x)));
  });
  return found;
}

function mayRunCodeOutsideImage(files: Files, file: FileId): boolean {
  const source = parsedSource(files, file);
  const compiled = filesCompiled(files, file);
  if (!(source !== null && compiled !== null)) return true;
  const isTestRunner = (site: usize): boolean => {
    const codeAnswer = site < compiled.codeAnswers.length ? compiled.codeAnswers[site] : null;
    if (
      codeAnswer !== null &&
      codeAnswer.kind === CodeAnswerKind.HostModule &&
      runtimeModuleFromRegistryId(codeAnswer.value) === RuntimeModule.BunTest
    )
      return true;
    return false;
  };
  const builtins = source.builtins;
  return (
    builtins.mentionsEvaluator() ||
    getsAtModuleLoader(files, file, builtins) ||
    asksForOriginalBesideMock(files.hir(file), files.bound(file), compiled.analysis, builtins, files.atoms, isTestRunner)
  );
}

class FoundByLoad implements Value {
  constructor(
    readonly entryPoints: Pinned<Vec<Pinned<FoundEntryPoint>>>,
    readonly followedWorkers: Pinned<Vec<[FileId, ExprId]>>,
    readonly namesOfLoads: Pinned<Vec<NameOfLoad>>,
    readonly namesWritten: Pinned<Vec<Pinned<EntryPointPaths>>>,
    readonly namesLeftOut: Pinned<Vec<Pinned<NameLeftOut>>>,
  ) {}
}

class ApplicationLoad implements Value {
  constructor(
    readonly host: Pinned<LoadHost>,
    readonly request: Pinned<CompileRequest>,
    readonly scope: Pinned<Vec<(a: Pooled) => void>> | null,
    readonly finishAssetReads: () => void,
  ) {}
}

class SharedLoadInputs implements Value {
  constructor(
    public disk: Pinned<Disk>,
    readonly sessions: PerProject2<Pinned<Session>>,
    readonly atoms: Pinned<Interner>,
    readonly applicationFold: Pinned<FoldInputs>,
    readonly builtinNames: Pinned<BuiltinNames>,
    readonly manifest: Pinned<Manifest>,
    readonly runtimeModules: Pinned<RuntimeModules>,
    readonly messages: LoadMessages,
  ) {}
}

class RuntimeLoadInputs implements Value {
  constructor(
    readonly fold: Inline<Pinned<FoldInputs>>,
    readonly code: Inline<Pinned<CodeOptions>>,
    readonly host: Inline<Pinned<RuntimeHost>>,
    readonly canLoadCodeAtRunTime: boolean,
    readonly loadsCodeByUnknownNamesAlone: boolean,
  ) {}
}

function createRuntimeModules(archive: Archive, options: Pinned<Options>): Pinned<RuntimeModules> {
  const runtimeModules = RuntimeModules.new(archive, options.load.omitsBuiltinModules)
    .withTestAliases(options.load.runsTests)
    .withFirstTexts(options.aot.takesFirstTexts);
  return runtimeModules;
}

export function buildLoadInNewSessions(
  self: Pinned<Build>,
  then: (a: Pinned<Build>, b: Pinned<LoadedBuild>) => Pinned<Written>,
): Pinned<Written> {
  const sessions = pinned(new PerProject<Pinned<Session>>(Session.new(), Session.new()));
  let sessionsPartLives = true;
  let sessionsPartLives2 = true;
  try {
    const result = caught((): Pinned<Written> => buildLoadInSessions(self, sessions.asRef(), then), ThrownLimitsStage);
    sessionsPartLives = false;
    const application = sessions.application;
    sessionsPartLives2 = false;
    self.retiredSessions.pushAll(application, sessions.runtime);
    if (result instanceof ThrownLimitsStage) throw result;
    return result;
  } finally {
    if (sessionsPartLives) sessions.application.drop();
    if (sessionsPartLives2) sessions.runtime.drop();
  }
}

function buildLoadInSessions(
  self: Pinned<Build>,
  sessions: PerProject2<Pinned<Session>>,
  then: (a: Pinned<Build>, b: Pinned<LoadedBuild>) => Pinned<Written>,
): Pinned<Written> {
  self.clock.start(Stage.Load);
  const steps = StepClock.new(Stage.Load);
  const options = self.options;
  const next = options.aot.threadCount === null ? pinned(fitThreadsToSources()) : pinned(ChosenThreads.new(self.threads));
  const old = self.chosenThreads;
  if (old !== null) old.drop();
  self.chosenThreads = next;
  let disk = createDisk(options, self.threads);
  let diskLives = true;
  try {
    if (self.provider.hasResolvePlugins()) {
      // A plugin may wait for another build.
      diskLives = false;
      const next = pinned(disk.withoutReaderThreads());
      if (diskLives) dropDisk(disk);
      disk = next;
      diskLives = true;
    }
    const applicationSession = sessions.application;
    const atoms = Interner.newIn(applicationSession);
    const builtinNames = BuiltinNames.new(atoms);
    const archive = Archive.embedded();
    const all = archive.manifest.getNatives();
    const find = ([name, isAlsoMember]: [Bytes, boolean]): [BuiltinId, boolean] | null => {
      const builtinName = findName(name);
      if (builtinName === null) return null;
      const builtinId = global(builtinName);
      if (builtinId === null) return null;
      return [builtinId, isAlsoMember];
    };
    if (NATIVES[0] === null) {
      const turn = beginOnce(addressOfElement(NATIVES, 0));
      try {
        if (NATIVES[0] === null) {
          NATIVES[0] = null;
          const vec = pinned(new Vec<[BuiltinId, boolean]>());
          for (const item of all) {
            const builtinId = find([item.name, item.isAlsoMemberOfGlobalThis]);
            if (builtinId === null) continue;
            vec.push(builtinId);
          }
          NATIVES[0] = vec;
        }
      } finally {
        endOnce(turn);
      }
    }
    const runtimeModules = createRuntimeModules(archive, options);
    const messages = LoadMessages.default();
    const provided = messages.withLog(log => {
      return self.provider.foldOptions(atoms, log);
    });
    const applicationFold = createApplicationFoldInputs(provided, atoms, self.platform, options.aot.runsInPlace || options.load.runsTests);
    const shared = pinned(
      new SharedLoadInputs(disk, sessions, atoms, applicationFold, builtinNames, archive.manifest, runtimeModules, messages),
    );
    steps.end("disk, names of built-ins, what folds");
    const result = caught(() => buildLoadProjects(self, shared, then), ThrownLimitsStage);
    diskLives = false;
    self.leftovers.push(new DiskAsSend(disk));
    if (result instanceof ThrownLimitsStage) throw result;
    return result;
  } finally {
    if (diskLives) dropDisk(disk);
  }
}

function buildLoadProjects(
  self: Pinned<Build>,
  shared: Pinned<SharedLoadInputs>,
  then: (a: Pinned<Build>, b: Pinned<LoadedBuild>) => Pinned<Written>,
): Pinned<Written> {
  const options = self.options;
  const base = pinned(options.code.clone());
  const code = pinned(
    new CodeOptions(
      base.workingDirectory.moved(),
      base.conditions.moved(),
      base.customConditions.moved(),
      base.prefersModuleField,
      base.extensionOrders.moved(),
      base.preservesSymlinks,
      base.nodePaths.moved(),
      base.tsconfigOverride,
      base.transpilesByWorkingDirectory,
      base.allowsEsModuleMark,
      base.jsx,
      base.forcedJsxDevelopment,
      /* mocksAnyFile */ options.load.runsTests,
      /* followsPathsToFunctionsOfOtherFiles */ options.load.runsTests,
      base.buildsExecutable,
      base.entryPointsThatRunFirst.moved(),
      base.ignoresDeclaredSideEffects,
      options.aot.looksForTypeErrors,
      /* checksDependencySources */ options.aot.dependencyTypeErrors !== DependencyTypeErrors.NotChecked,
    ),
  );
  const host = LoadHost.new(
    new LoadHostInput(shared.disk, self.provider, options, shared.runtimeModules, shared.messages, shared.builtinNames, self.platform),
  );
  const host2 = host.readingInBackgroundAfterLoad();
  const entryPoints: EntryPoints = { kind: EntryPointsKind.Written, value: options.entryPoints.all() };
  const x = options.aot.runsTests && !options.aot.checksOnly;
  const request = pinned(
    new CompileRequest(
      entryPoints,
      code,
      shared.applicationFold,
      shared.atoms,
      options.typescriptLibs,
      /* projectOrigin */ x ? FileOrigin.TestedSource : FileOrigin.NoFile,
      self.threads,
      /* progress */ null,
      /* leftOutBodies */ null,
      options.aot.discardsFirstVisits,
      options.aot.checkOrder,
    ),
  );
  let result: Pinned<Written> | ThrownLimitsStage;
  try {
    const scope = boxed<Pinned<Vec<(a: Pooled) => void>> | null>(null).value;
    let areAssetReadsFinished: boolean = false;
    const finishAssetReads = (): void => {
      const old = areAssetReadsFinished;
      areAssetReadsFinished = true;
      if (!old) {
        host2.finishBackgroundReads();
        return;
      }
    };
    const project = new ApplicationLoad(host2, request, scope, finishAssetReads);
    const result2 = caught((): Pinned<Written> => buildLoadAndCompile(self, shared, project, then), ThrownLimitsStage);
    finishAssetReads();
    self.diagnostics.addLoadMessages(shared.messages);
    if (result2 instanceof ThrownLimitsStage) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownLimitsStage)) throw e;
    result = e;
  }
  self.leftovers.push(host2.intoLeftovers());
  if (result instanceof ThrownLimitsStage) throw result;
  return result;
}

function buildLoadAndCompile(
  self: Pinned<Build>,
  shared: Pinned<SharedLoadInputs>,
  project: ApplicationLoad,
  then: (a: Pinned<Build>, b: Pinned<LoadedBuild>) => Pinned<Written>,
): Pinned<Written> {
  const options = self.options;
  const { host, request } = project;
  const steps = StepClock.new(Stage.Load);
  let application: Pinned<LoadedProgram>;
  let found: FoundByLoad;
  if (options.aot.checksOnly) {
    const sharedApplication = buildLoadApplication(self, shared, project, request);
    let application2Lives = true;
    try {
      const followedWorkers = pinned(findNamedWorkers(sharedApplication.files));
      const foundByLoad = new FoundByLoad(
        /* entryPoints */ new Vec<Pinned<FoundEntryPoint>>(),
        followedWorkers,
        /* namesOfLoads */ new Vec<NameOfLoad>(),
        /* namesWritten */ new Vec<Pinned<EntryPointPaths>>(),
        /* namesLeftOut */ new Vec<Pinned<NameLeftOut>>(),
      );
      application2Lives = false;
      application = sharedApplication;
      found = foundByLoad;
    } finally {
      if (application2Lives) sharedApplication.drop();
    }
  } else {
    const finder = EntryPointFinder.new(new FinderInput(host, request.code, options));
    const find = (code: CodeView): Pinned<EntryPointsFound> => finder.find(code);
    const requestThatFinds = pinned(
      new CompileRequest(
        { kind: EntryPointsKind.WrittenAndFound, first: options.entryPoints.all(), second: find },
        request.code,
        request.fold,
        request.atoms,
        request.libs,
        request.projectOrigin,
        request.threads,
        request.progress,
        request.leftOutBodies,
        request.discardsFirstVisits,
        request.order,
      ),
    );
    const application2 = caught(() => buildLoadApplication(self, shared, project, requestThatFinds), ThrownLimitsStage);
    const application3 = application2;
    let resultLives = true;
    try {
      if (application2 instanceof ThrownLimitsStage) {
        const all = host.takeFailedLoads().all();
        for (const [, log] of all) host.say(log);
        self.diagnostics.addLoadMessages(shared.messages);
      }
      resultLives = false;
      if (application2 instanceof ThrownLimitsStage) throw application2;
      let application3Lives = true;
      try {
        const namesWritten = pinned(finder.takeNamesWritten());
        const namesLeftOut = pinned(finder.takeExcludedNames());
        const [entryPoints, followedWorkers, namesOfLoads]: [
          Pinned<Vec<Pinned<FoundEntryPoint>>>,
          Pinned<Vec<[FileId, ExprId]>>,
          Pinned<Vec<NameOfLoad>>,
        ] = finder.finish(application2.files, options.entryPoints.length);
        const foundByLoad = new FoundByLoad(entryPoints, followedWorkers, namesOfLoads, namesWritten, namesLeftOut);
        application3Lives = false;
        application = application2;
        found = foundByLoad;
      } finally {
        if (application3Lives) application2.drop();
      }
    } finally {
      if (resultLives && !(application3 instanceof ThrownLimitsStage)) application3.drop();
    }
  }
  try {
    steps.end("the application");
    readAssets(project.scope, host);
    return buildCompileLoaded(self, shared, project, application, found, then);
  } finally {
    application.drop();
  }
}

/** What fails while a file loads that only a Worker may start stops no build: the file throws where it is loaded. */
function buildRefuseGuessedFiles(self: Pinned<Build>, files: Files, host: Pinned<LoadHost>): void {
  const guessed = self.filesOfGuesses;
  const isGuessed = (file: FileId): boolean => !(searchBy(guessed.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize);
  const refused = pinned(new Vec<[u32, Pinned<Buf>]>());
  const all = host.takeFailedLoads().all();
  for (const [path, log] of all) {
    const file = files.codeGraph.compiledFiles.find(item => isSame(filesFileName(files, item), path.bytes())) ?? null;
    if (file !== null && isGuessed(file)) {
      refused.push([file, firstErrorOf(log)]);
      warnInsteadOfErrors(log);
    }
    host.say(log);
  }
  for (const file of guessed.all()) {
    const source = parsedSource(files, file);
    const first = source !== null ? (source.diagnostics.length > 0 ? source.diagnostics.room[0] : null) : null;
    if (first !== null) {
      const sentence = pinned(codeMessage_VecU8(first.code, first.arguments_.all()));
      refused.push([file, sentence]);
    }
  }
  sortPart(refused.room, 0, refused.length, (x, y) => {
    const buffer = x[1];
    const buffer2 = y[1];
    return fileIdCmp(x[0], y[0]) || orderOfBytes(buffer.bytes(), buffer2.bytes());
  });
  refused.dedup((x, y) => x[0] === y[0]);
  self.refusedGuessedFiles.become(refused);
}

function buildCompileLoaded(
  self: Pinned<Build>,
  shared: Pinned<SharedLoadInputs>,
  project: ApplicationLoad,
  application: Pinned<LoadedProgram>,
  found: FoundByLoad,
  then: (a: Pinned<Build>, b: Pinned<LoadedBuild>) => Pinned<Written>,
): Pinned<Written> {
  const options = self.options;
  const { host, request } = project;
  const files = application.files;
  const inParallel = buildParallelRunner(self);
  const steps = StepClock.new(Stage.Load);
  const contents = collectProgramContents(
    new ContentsInput(
      files,
      options,
      found.entryPoints.moved(),
      found.followedWorkers.moved(),
      /* anyFileMayBecomeMainModule */ host.mayAnyFileBecomeMainModule(),
      /* isEveryTextAsked */ !host.getHasFileThatAsksForWhatUnseenCodeFinds(),
      shared.builtinNames,
      self.platform,
      inParallel,
    ),
  );
  steps.end("contents of the program");
  const fileIds: Pinned<Vec<FileId>> =
    options.aot.checksOnly || options.load.runsTests
      ? new Vec<u32>()
      : findGuessedFiles(files, options.entryPoints.length, contents.foundEntryPoints.all());
  self.filesOfGuesses.become(fileIds);
  buildRefuseGuessedFiles(self, files, host);
  self.diagnostics.addLoadMessages(shared.messages);
  const servesUnseenCode = options.canLoadCodeAtRunTime();
  const all = files.codeGraph.compiledFiles;
  const staysBesideImports =
    options.aot.onlyTestsLoadCodeFromDisk &&
    !options.canLoadCodeAtRunTime() &&
    !contents.loadsCodeOnDiskByUnknownPath &&
    !contents.anyModuleLoadsAgain &&
    !contents.run.loads.readsFilesFromDisk() &&
    !all.some(
      x =>
        !(x < contents.run.rejectsUncompiledCode.length && contents.run.rejectsUncompiledCode.room[x] === true) &&
        mayRunCodeOutsideImage(files, x),
    );
  const start = new StartOfRun(false, true);
  const usedAtStart = pinned(builtinsUsedAtStart(options.aot, start));
  const further = new FurtherLibraryCode(
    usedAtStart.all(),
    mayInterpretFiles(options.aot),
    /* leavesCompiledFiles */ !staysBesideImports,
    servesUnseenCode,
    options.aot.loadsCodeFromDisk,
    /* hasFileThatAsksForIt */ host.getHasFileThatAsksForWhatUnseenCodeFinds(),
  );
  const roots = collectRuntimeRoots(files, contents, shared.runtimeModules, self.platform, further, inParallel);
  self.staysInCompiledFiles = staysBesideImports && !roots.importsUncompiledCode;
  const session = shared.sessions.runtime;
  // A string can import code from disk, and that code any built-in module.
  const evaluatesText = options.aot.loadsCodeFromDisk && !options.load.runsTests && mayEvaluateText(files);
  const inputs = buildCreateRuntimeLoadInputs(self, shared, session, roots, contents, evaluatesText);
  const runtimeRequest = buildCreateRuntimeRequest(self, shared, inputs, roots.paths.all());
  const { host: runtimeHost, canLoadCodeAtRunTime } = inputs;
  const input = buildCreateFreezeInput(self, shared, application, null, contents.foundEntryPoints.all());
  input.levelsAboveRoot = host.getLevelsAboveRoot();
  const lost = host.getFileLostWithTextsOfOtherLevels();
  let result: true | ThrownInternalError;
  try {
    if (lost !== null) throw new ThrownInternalError(new InternalError(Stage.Load, concat(ONLY_AT_THE, lost.bytes())));
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownInternalError)) throw e;
    result = e;
  }
  buildStopAtInternalError(self, result);
  steps.end("roots of the library");
  const beside = runBeside_ResultFrozenSourcesInternalErrorResultLoadedkxk1v9(
    buildBesideRunner(self),
    (): FrozenSources => freezeSources(input, inParallel),
    (): Pinned<LoadedProgram> => loadProgram(session, new RuntimeHostAsCodeHost(runtimeHost), runtimeRequest),
  );
  const [frozenApplication, runtime] = beside;
  let runtimeLives = true;
  try {
    steps.end("freeze the application beside the load of the library");
    runtimeLives = false;
    const runtime2 = buildFinishLoad(self, runtime, runtimeRequest, shared.messages);
    let runtime2Lives = true;
    try {
      const programs = new PerProject2<Pinned<LoadedProgram>>(application, runtime2);
      const sources = buildFreezeProjects(self, shared, programs, roots, frozenApplication);
      buildStopIfErrors(self, Stage.Load);
      steps.end("freeze the library, paths across the projects");
      const view = new ProgramView(application, sources.application);
      if (!options.load.runsTests) {
        const projectRoot = options.load.projectRoot;
        self.startedWorkers.namesLeftOut.become(describeExcludedNames(view, projectRoot.bytes(), found.namesLeftOut.all()));
        for (const diagnostic of findUnknownNodeWorkers(files, contents, self.startedWorkers.namesLeftOut.bytes()).all()) {
          self.diagnostics.add(view, diagnostic);
        }
        if (!options.aot.checksOnly) self.missingNodeWorkers.become(findMissingNodeWorkers(files, contents));
      }
      if (!options.aot.checksOnly && !options.aot.runsInPlace) {
        warnOfFilesLeftOutByPatterns(self.diagnostics, view, host);
        warnAboutTypedFiles(self.diagnostics, view, host);
        warnOfGuessesLeftOut(self.diagnostics, view, host);
        warnOfTypesUnreadAtRequires(self.diagnostics, view);
        if (!options.aot.loadsCodeFromDisk) {
          warnOfNamesUnreadAtLoadsFoundLate(self.diagnostics, view);
          warnOfFoldersUnreadAtResolves(self.diagnostics, view, host);
          warnOfMadeRequiresThatGoOutOfSight(self.diagnostics, view);
          self.resolvesThatMiss.become(findResolvesThatMiss(view, host));
        }
      }
      const aot = options.aot;
      const ignoreCommentOptions = new IgnoreCommentOptions(
        !aot.checksOnly && !aot.runsInPlace && !aot.loadsCodeFromDisk,
        (aot.explain & EXPLAIN_SET_TEXT) !== 0,
      );
      self.diagnostics.readIgnoreComments(view, ignoreCommentOptions);
      self.startedWorkers.followedAt.become(findWorkerPositions(files, sources.application, contents.followedWorkers.all()));
      if (options.aot.loadsCodeFromDisk)
        self.startedWorkers.namedAt.become(findWorkerPositions(files, sources.application, findNamedWorkers(files).all()));
      if (!options.aot.checksOnly) {
        self.startedWorkers.code = codeOfWorkers(contents);
        self.startedWorkers.levelsAboveRoot = sources.application.levelsAboveRoot;
        const [names, said]: [Pinned<Vec<Pinned<EntryPointPaths>>>, Pinned<Vec<Pinned<DiagnosticsDiagnostic>>>] = collectEntryPointAliases(
          files,
          sources.application,
          countFolders(options.paths.rootDirectory.bytes()),
          found.namesWritten,
        );
        self.startedWorkers.names.become(names);
        self.startedWorkers.namesOfLoads.become(found.namesOfLoads);
        for (const diagnostic of said.all()) self.diagnostics.add(null, diagnostic);
        buildStopIfErrors(self, Stage.Load);
      }
      steps.end("other names of entry points");
      const projects = pinned(
        new PerProject<Pinned<LoadedProject>>(
          new LoadedProject(/* loaded */ application, new LoadHostAsCodeHost(host), request, sources.application.moved()),
          new LoadedProject(/* loaded */ runtime2, new RuntimeHostAsCodeHost(runtimeHost), runtimeRequest, sources.runtime.moved()),
        ),
      );
      const loaded = pinned(
        new LoadedBuild(
          projects.moved(),
          shared.atoms,
          shared.messages,
          shared.builtinNames,
          contents,
          canLoadCodeAtRunTime,
          project.finishAssetReads,
        ),
      );
      return then(self, loaded);
    } finally {
      if (runtime2Lives) runtime2.drop();
    }
  } finally {
    if (runtimeLives && !(runtime instanceof ThrownLoadFailure)) runtime.drop();
  }
}

function buildCreateRuntimeLoadInputs(
  self: Pinned<Build>,
  shared: Pinned<SharedLoadInputs>,
  session: Pinned<Session>,
  roots: Pinned<RuntimeRoots>,
  contents: Pinned<ProgramContents>,
  evaluatesText: boolean,
): Pinned<RuntimeLoadInputs> {
  const options = self.options;
  const isToldOfCode = options.canLoadCodeAtRunTime() || roots.importsUncompiledCode;
  const makesNames = evaluatesText || contents.loadsByUnknownPath || (contents.loadsByUnknownName && !options.load.runsTests);
  const loadsCodeByUnknownNamesAlone = !isToldOfCode && makesNames && options.aot.loadsCodeFromDisk;
  const canLoadCodeAtRunTime = isToldOfCode || loadsCodeByUnknownNamesAlone;
  const readsAllThatFilesAskFor = canLoadCodeAtRunTime || roots.holdsWhatUnseenCodeFinds;
  const x = createRuntimeFoldInputs(
    shared.manifest,
    shared.atoms,
    shared.messages,
    self.platform,
    new ProgramFacts(
      canLoadCodeAtRunTime,
      /* canLoadAddonsAtRunTime */ canLoadCodeAtRunTime ||
        (contents.loadsByUnknownPath && (options.aot.onlyTestsLoadCodeFromDisk || contents.embedsAddonAsFile)),
      /* canBeClusterWorker */ roots.importsCluster || canLoadCodeAtRunTime,
      contents.canReplaceBuiltins(),
      contents.canReplaceBuiltinFunctions(),
      canLoadCodeAtRunTime || contents.processReachesCodeOnItsPrototypes,
      /* warningsLoadEvents */ canLoadCodeAtRunTime ||
        contents.loadsByUnknownName ||
        contents.inspectsPrototypeChainOfProcess ||
        roots.loadsEvents,
      /* canLoadNodePath */ canLoadCodeAtRunTime || contents.loadsByUnknownName || roots.loadsPath,
      options.aot.takesFirstTexts,
    ),
  );
  const tsconfigOverride = pinned(new Buf());
  for (const item of [VIRTUAL_ROOT, letters("tsconfig.json")] as const) tsconfigOverride.add(item);
  const base = pinned(CodeOptions.bunRun(stripSuffix(VIRTUAL_ROOT, "/") ?? VIRTUAL_ROOT));
  return new RuntimeLoadInputs(
    /* fold */ x.moved(),
    new CodeOptions(
      base.workingDirectory.moved(),
      base.conditions.moved(),
      base.customConditions.moved(),
      base.prefersModuleField,
      base.extensionOrders.moved(),
      base.preservesSymlinks,
      base.nodePaths.moved(),
      tsconfigOverride,
      base.transpilesByWorkingDirectory,
      base.allowsEsModuleMark,
      base.jsx,
      base.forcedJsxDevelopment,
      base.mocksAnyFile,
      base.followsPathsToFunctionsOfOtherFiles,
      base.buildsExecutable,
      base.entryPointsThatRunFirst.moved(),
      base.ignoresDeclaredSideEffects,
      base.looksForTypeErrors,
      base.checksDependencySources,
    ),
    new RuntimeHost(
      shared.disk,
      shared.runtimeModules,
      shared.builtinNames,
      self.platform,
      contents.replacedBuiltins,
      /* unlockedBuiltins */ contents.run.membersWrittenAsReads,
      shared.messages,
      /* unreadable */ GuardedBy.default_2<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(vecVecU8Default).moved(),
      shared.manifest,
      !readsAllThatFilesAskFor ? ReachWhileLoading.new(roots.asks) : null,
      /* readsTypes */ readsAllThatFilesAskFor || !roots.asks.isEmpty(),
    ),
    canLoadCodeAtRunTime,
    loadsCodeByUnknownNamesAlone,
  );
}

function buildCreateRuntimeRequest(
  self: Pinned<Build>,
  shared: Pinned<SharedLoadInputs>,
  inputs: Pinned<RuntimeLoadInputs>,
  rootPaths: Lasting<Pinned<Buf>[]>,
): Pinned<CompileRequest> {
  return new CompileRequest(
    { kind: EntryPointsKind.Resolved, value: rootPaths },
    inputs.code,
    inputs.fold,
    shared.atoms,
    self.options.typescriptLibs,
    /* projectOrigin */ FileOrigin.Runtime,
    self.threads,
    /* progress */ null,
    /* leftOutBodies */ null,
    self.options.aot.discardsFirstVisits,
    self.options.aot.checkOrder,
  );
}

function buildLoadApplication(
  self: Pinned<Build>,
  shared: Pinned<SharedLoadInputs>,
  project: ApplicationLoad,
  request: Pinned<CompileRequest>,
): Pinned<LoadedProgram> {
  const result = caught(
    (): Pinned<LoadedProgram> => loadProgram(shared.sessions.application, new LoadHostAsCodeHost(project.host), request),
    ThrownLoadFailure,
  );
  let resultLives = true;
  try {
    if (!project.host.readsInBackgroundAfterLoad) project.finishAssetReads();
    resultLives = false;
    return buildFinishLoad(self, result, request, shared.messages);
  } finally {
    if (resultLives && !(result instanceof ThrownLoadFailure)) result.drop();
  }
}

function buildFinishLoad(
  self: Pinned<Build>,
  result: Pinned<LoadedProgram> | ThrownLoadFailure,
  request: Pinned<CompileRequest>,
  messages: LoadMessages,
): Pinned<LoadedProgram> {
  let resultLives = true;
  try {
    self.diagnostics.addLoadMessages(messages);
    if (!(result instanceof ThrownLoadFailure)) {
      resultLives = false;
      let resultLives2 = true;
      try {
        const diagnostics = pinned(result.diagnostics.taken());
        self.diagnostics.addBuildDiagnostics(Stage.Load, diagnostics);
        resultLives2 = false;
        return result;
      } finally {
        if (resultLives2) result.drop();
      }
    }
    const failure = result.error;
    const entryPoints = request.entryPoints;
    let entryPointNames: Lasting<Pinned<Buf>[]>;
    if (entryPoints.kind === EntryPointsKind.Written || entryPoints.kind === EntryPointsKind.WrittenAndFound) {
      const specifiers =
        entryPoints.kind === EntryPointsKind.Written
          ? entryPoints.value
          : entryPoints.kind === EntryPointsKind.WrittenAndFound
            ? entryPoints.first
            : unreachable();
      entryPointNames = specifiers;
    } else {
      const paths = entryPoints.value;
      entryPointNames = paths;
    }
    self.diagnostics.addLoadFailure(failure, entryPointNames);
    throw new ThrownLimitsStage(Stage.Load);
  } finally {
    if (resultLives && !(result instanceof ThrownLoadFailure)) result.drop();
  }
}

function buildCreateFreezeInput(
  self: Pinned<Build>,
  shared: Pinned<SharedLoadInputs>,
  loaded: Pinned<LoadedProgram>,
  roots: Pinned<RuntimeRoots> | null,
  foundEntryPoints: Lasting<Pinned<FoundEntryPoint>[]>,
): Pinned<FreezeInput> {
  const project = roots !== null ? ProjectId.Runtime : ProjectId.Application;
  const manifest = shared.manifest;
  const hostLoadedModules: Lasting<RuntimeModule[]> = roots !== null ? roots.hostLoadedModules.all() : [];
  roots !== null ? roots.modulesNamedAtRunTime.all() : [];
  return new FreezeInput(project, loaded.files, self.options, manifest, hostLoadedModules, foundEntryPoints, /* levelsAboveRoot */ null);
}

function buildFreezeProjects(
  self: Pinned<Build>,
  shared: Pinned<SharedLoadInputs>,
  programs: PerProject2<Pinned<LoadedProgram>>,
  roots: Pinned<RuntimeRoots>,
  frozenApplication: FrozenSources | ThrownInternalError,
): Pinned<PerProject<Pinned<Sources>>> {
  const inParallel = buildParallelRunner(self);
  const refused = self.refusedGuessedFiles;
  let frozenApplication2: FrozenSources | ThrownInternalError;
  try {
    if (frozenApplication instanceof ThrownInternalError) throw frozenApplication;
    frozenApplication.diagnostics.leaveOutErrors(
      (file: FileId): boolean => !(searchBy(refused.all(), x => fileIdCmp(x[0], file)) instanceof ThrownUsize),
    );
    frozenApplication2 = frozenApplication;
  } catch (e) {
    if (!(e instanceof ThrownInternalError)) throw e;
    frozenApplication2 = e;
  }
  const application = buildFinishFreeze(self, programs.application, frozenApplication2);
  const input = buildCreateFreezeInput(self, shared, programs.runtime, roots, []);
  const runtime = caught((): FrozenSources => freezeSources(input, inParallel), ThrownInternalError);
  const sources = pinned(new PerProject<Pinned<Sources>>(application.moved(), buildFinishFreeze(self, programs.runtime, runtime).moved()));
  const frozen = sources.asRef();
  const frozen2 = frozen.map_2((project: ProjectId, sources: Pinned<Sources>): [Files, Pinned<Sources>] => [
    programs.get(project).files,
    sources,
  ]);
  buildStopIfErrors(self, Stage.Load);
  const result = failureOf(() => checkUniquePathsAcrossProjects(frozen2), ThrownInternalError);
  buildStopAtInternalError(self, result);
  return sources;
}

function buildStopAtInternalError_FrozenSources(self: Pinned<Build>, result: FrozenSources | ThrownInternalError): FrozenSources {
  try {
    if (result instanceof ThrownInternalError) throw result;
    return result;
  } catch (e) {
    if (!(e instanceof ThrownInternalError)) throw e;
    const error = e.error;
    self.diagnostics.addInternalError(error);
    throw new ThrownLimitsStage(Stage.Load);
  }
}

function buildStopAtInternalError(self: Pinned<Build>, result: true | ThrownInternalError): void {
  try {
    if (result instanceof ThrownInternalError) throw result;
  } catch (e) {
    if (!(e instanceof ThrownInternalError)) throw e;
    const error = e.error;
    self.diagnostics.addInternalError(error);
    throw new ThrownLimitsStage(Stage.Load);
  }
}

function buildFinishFreeze(
  self: Pinned<Build>,
  loaded: Pinned<LoadedProgram>,
  frozen: FrozenSources | ThrownInternalError,
): Pinned<Sources> {
  "use inline";
  const stop = buildStopAtInternalError_FrozenSources(self, frozen);
  const { sources, diagnostics } = stop;
  const view = new ProgramView(loaded, sources);
  self.diagnostics.addBuffer(view, diagnostics);
  return sources;
}
