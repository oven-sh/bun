"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { orderOfOptions } from "../../../../rust/formatting.ts";
import { at2, lastPositionFrom } from "../../../../rust/lists.ts";
import { makeOnce } from "../../../../rust/threads.ts";
import { Vec, chunkByList, isSameList, mappedList, orderOfAll, pinned, reversePart, roomy, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, int, letters, subarray, u64 } from "dough";
import type { ResolvedBuiltins } from "../../builtins/resolve.ts";
import {
  BUILTIN_FLAGS_EVALUATES_TEXT,
  BUILTIN_FLAGS_IS_GLOBAL_OBJECT,
  BUILTIN_FLAGS_LOADS_MODULE_BY_NAME,
  BUILTIN_FLAGS_RUNS_UNSEEN_CODE,
  Origin,
} from "../../builtins/table/entries.ts";
import { EntryPointPaths } from "../../compile/paths.ts";
import { isNameOfText, loaderNamedByPath_VecU8 } from "../../module-keys.ts";
import type { EntryText, Options, PathOptions } from "../../options.ts";
import { filterEach } from "../../ir/parallel.ts";
import { findFilesFollowedFurtherThanBundler } from "./load-names.ts";
import { PlaceOfName, WorkerNameFormKind, type WorkerStart, readFileUrl, sourcePathOf } from "./worker-entries.ts";
import { LoadHostAsCodeHost } from "../disk-delegation.ts";
import { contains } from "../externals.ts";
import { type LoadHost, ResolveWhoseFoldersBringNothing } from "../host.ts";
import { isHostPath, isInNodeModules } from "../index.ts";
import { givesData, scriptKindOf } from "../loaders.ts";
import { FOLDER_ABOVE_ROOT, computeRelativePath, countFolders, spellFolderAboveRoot, spellWithOtherLevels } from "../module-paths.ts";
import { type ParsedSource, SourceKindTag, parsedSourceIn } from "../sources.ts";
import { countLevelsAboveRoot } from "../sources/freeze.ts";
import { logsStages } from "../../statistics.ts";
import { sayLoadGoesOn } from "../../test-run-report/index.ts";
import { Loader } from "../../../ast/loader.ts";
import { CodeGenerationFromStrings } from "../../../bun-core/code-generation.ts";
import { containsChar, immutableLastIndexOfChar, indexOf, indexOfCharPos, split } from "../../../bun-core/string/immutable.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { canonicalId, lookupEntry } from "../../../codegen/aot-builtin-table.ts";
import { optionUsizeCmp } from "../../../common/answers.ts";
import {
  OfAtomAtomAndBoolean,
  OfAtomAtomAndU32,
  OfBuf,
  OfBufAndMaybeUsize,
  OfBytes4,
  OfU32AndU32AndU32,
  OfU32AndU32AndU32AndMaybeU32,
} from "../../../common/manuals.ts";
import { CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { BTreeMap, Entry as BtreeMapEntry, IntoIter, placeOf } from "../../../model/alloc/collections/btree/map.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap, type Iter as MapIter } from "../../../model/std/collections/hash/map.ts";
import { HashSet, Iter as SetIter } from "../../../model/std/collections/hash/set.ts";
import { isAbsolute, isPackagePath } from "../../../paths/index.ts";
import { type SemaAtom, exports } from "../../../sema/atom.ts";
import { BindingTag, CodeUnitKind } from "../../../sema/bind/runtime.ts";
import { FileFinder, FileFinderTables, resolveNamesKnownInPart } from "../../../sema/driver/compile/load.ts";
import { fromNative, toNative } from "../../../sema/driver/host.ts";
import { type ExprId, ExprKindTag, FLAGS_ASYNC, type StmtId, StmtKindTag, stmtIdFrom } from "../../../sema/hir.ts";
import { ImportSiteKindTag, type ImportSpecifier, ImportSpecifierKind, ResolvedForm } from "../../../sema/import-sites.ts";
import { type FileId, type Files, fileIdCmp } from "../../../sema/program.ts";
import {
  CodeAnswerKind,
  type CodeView,
  EntryPointsFound,
  FilesAsCodeView,
  NamingLoad,
  filesAnalysis,
} from "../../../sema/program/code-graph.ts";
import { isDeclarationFileName, normalizeSlashes, toPath } from "../../../sema/resolve.ts";
import type { CodeHost } from "../../../sema/resolve/code-host.ts";
import { CodeOptions } from "../../../sema/resolve/code/options.ts";
import { joinUnrooted } from "../../../sema/resolve/code/search.ts";
import {
  sharedSortUnstable,
  sharedSortUnstable_FileIdAndBool,
  sharedSortUnstable_VecU8AndVecU8AndFoundEntryPoint,
} from "../../../sema/util.ts";
import { GuardedBy } from "../../../threading/guarded.ts";
import { indexOfCharUsize } from "../../../ahead.ts";

function dropFileFinderTables(fileFinderTables: FileFinderTables): void {
  fileFinderTables.session.drop();
}

function foundBecauseCmp(self: FoundBecause, other: FoundBecause): int {
  return orderOf(self, other);
}

export const enum FoundBecause {
  StartsWorker,
  MayStartWorker,
  NamedByData,
  PassedForParameter,
  FollowedFurtherThanBundler,
  WrittenInArm,
}

export function foundBecauseIsForWorker(self: FoundBecause): boolean {
  "use inline";
  if (self === FoundBecause.StartsWorker || self === FoundBecause.MayStartWorker) return true;
  return false;
}

export class FoundEntryPoint implements Value {
  constructor(
    readonly sourcePath: Inline<Pinned<Buf>>,
    readonly name: Inline<Pinned<Buf>>,
    public because: FoundBecause,
    readonly startedAt: [Pinned<Buf>, u32] | null,
    readonly starts: Inline<Pinned<Vec<[FileId, u32]>>>,
    /** Nothing more than a Worker that may start from it names the file. */
    public isGuess: boolean,
  ) {}

  clone(this: Pinned<FoundEntryPoint>): FoundEntryPoint {
    const startedAt = this.startedAt;
    return new FoundEntryPoint(
      this.sourcePath.clone(),
      this.name.clone(),
      this.because,
      startedAt !== null ? [startedAt[0].clone(), startedAt[1]] : null,
      this.starts.clone(),
      this.isGuess,
    );
  }

  cmp(this: Pinned<FoundEntryPoint>, other: Pinned<FoundEntryPoint>): int {
    const cmp = orderOfBytes(this.sourcePath.bytes(), other.sourcePath.bytes());
    if (cmp === 0) {
      const cmp2 = orderOfBytes(this.name.bytes(), other.name.bytes());
      if (cmp2 === 0) {
        const cmp3 = foundBecauseCmp(this.because, other.because);
        if (cmp3 === 0) {
          const cmp2 = orderOfOptions(this.startedAt, other.startedAt, (x, y) => {
            const buffer = x[0];
            const buffer2 = y[0];
            const x2 = x[1];
            const x3 = y[1];
            return orderOfBytes(buffer.bytes(), buffer2.bytes()) || orderOf(x2, x3);
          });
          if (cmp2 === 0) {
            const cmp3 = orderOfAll(this.starts.all(), other.starts.all(), (x, y) => {
              const x2 = x[1];
              const x3 = y[1];
              return fileIdCmp(x[0], y[0]) || orderOf(x2, x3);
            });
            if (cmp3 === 0) return bitOf(this.isGuess) - bitOf(other.isGuess);
            return cmp3;
          }
          return cmp2;
        }
        return cmp3;
      }
      return cmp2;
    }
    return cmp;
  }
}

function leftOutBecauseCmp(self: LeftOutBecause, other: LeftOutBecause): int {
  return orderOf(self, other);
}

export const enum LeftOutBecause {
  LiesOutsideRoot,
  KeptOutByPlugin,
}

function nameLeftOutCmp(self: Pinned<NameLeftOut>, other: Pinned<NameLeftOut>): int {
  const cmp = leftOutBecauseCmp(self.because, other.because);
  if (cmp === 0) {
    const cmp2 = orderOfBytes(self.leadsTo.bytes(), other.leadsTo.bytes());
    if (cmp2 === 0) {
      const cmp3 = orderOfBytes(self.name.bytes(), other.name.bytes());
      if (cmp3 === 0) {
        const cmp2 = orderOfBytes(self.writtenIn.bytes(), other.writtenIn.bytes());
        if (cmp2 === 0) return orderOf(self.writtenAt, other.writtenAt);
        return cmp2;
      }
      return cmp3;
    }
    return cmp2;
  }
  return cmp;
}

/** A text that may be the name of a Worker's file, and the file, which isn't compiled. */
export class NameLeftOut implements Value {
  constructor(
    readonly because: LeftOutBecause,
    readonly leadsTo: Inline<Pinned<Buf>>,
    readonly name: Inline<Pinned<Buf>>,
    readonly writtenIn: Inline<Pinned<Buf>>,
    readonly writtenAt: u32,
  ) {}

  clone(this: Pinned<NameLeftOut>): NameLeftOut {
    return new NameLeftOut(this.because, this.leadsTo.clone(), this.name.clone(), this.writtenIn.clone(), this.writtenAt);
  }
}

export class FinderInput implements Value {
  constructor(
    readonly host: Pinned<LoadHost>,
    readonly code: Pinned<CodeOptions>,
    readonly options: Pinned<Options>,
  ) {}
}

function readAsHash(self: ReadAs, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

const enum ReadAs {
  EntryPoint,
  PathFromOwnFolder,
  Url,
  Import,
  Require,
}

class Question implements Value {
  constructor(
    readonly fileName: Pinned<Buf>,
    readonly readAs: ReadAs,
    readonly names: Pinned<Vec<[Pinned<Buf>, Pinned<Buf> | null]>>,
    readonly isGuess: boolean,
    /** Nothing says that a Worker starts from the file. */
    readonly isWrittenElsewhere: boolean,
  ) {}

  eq(other: Question): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  equals(question: Question): boolean {
    return (
      isSame(this.fileName.bytes(), question.fileName.bytes()) &&
      this.readAs === question.readAs &&
      isSameList(this.names.all(), question.names.all(), (x, y) => {
        const buffer = x[0];
        const buffer2 = y[0];
        const buf = x[1];
        const buf2 = y[1];
        return (
          isSame(buffer.bytes(), buffer2.bytes()) &&
          (buf === null || buf2 === null ? buf === null && buf2 === null : isSame(buf.bytes(), buf2.bytes()))
        );
      }) &&
      this.isGuess === question.isGuess &&
      this.isWrittenElsewhere === question.isWrittenElsewhere
    );
  }

  hash2(state: Pinned<FxHasher>): void {
    state.writeUsize(this.fileName.length);
    state.write(this.fileName.bytes());
    readAsHash(this.readAs, state);
    state.writeUsize(this.names.length);
    for (const name of this.names.all()) {
      const buffer = name[0];
      state.writeUsize(buffer.length);
      state.write(buffer.bytes());
      const buf = name[1];
      state.writeIsize(bitOf(buf !== null));
      if (buf !== null) {
        state.writeUsize(buf.length);
        state.write(buf.bytes());
      }
    }
    state.writeU8(bitOf(this.isGuess));
    state.writeU8(bitOf(this.isWrittenElsewhere));
  }

  nameOfPackage(): Bytes | null {
    const x = this.readAs;
    if ((x === ReadAs.Import || x === ReadAs.Require) && this.names.length === 1 && this.names.room[0][1] === null) {
      const name = this.names.room[0][0];
      const name2 = name.bytes();
      return isPackagePath(name2) ? name.bytes() : null;
    }
    return null;
  }
}

class NameAsked implements Value {
  constructor(
    readonly fileName: Pinned<Buf>,
    readonly name: Pinned<Buf>,
    readonly isRequire: boolean,
    readonly keysOfAnswer: Pinned<Vec<Pinned<Buf>>>,
  ) {}
}

/** What a load that may also get an unknown name finds by a name that the program writes. */
export class NameOfLoad implements Value {
  constructor(
    readonly askedIn: FileId,
    readonly name: Pinned<Buf>,
    readonly isRequire: boolean,
    readonly leadsTo: FileId,
  ) {}
}

/** `@scope/name` of `@scope/name/file`. */
function packageOf(name: Bytes): Bytes {
  const starts = startsWithText(name, "@");
  let afterScope: usize;
  if (starts) {
    const index = indexOfCharUsize(name, ch("/"));
    afterScope = index !== null ? index + 1 : name.length;
  } else {
    afterScope = 0;
  }
  const end: usize | null = indexOfCharPos(name, ch("/"), afterScope);
  return name.subarray(0, end ?? name.length);
}

/** `path` lies in `node_modules/<the package of name>` beside the file or further up: no link leads there. */
function liesWhereNameIsLookedFor(fileName: Bytes, name: Bytes, path: Bytes): boolean {
  const folder = pinned(concat(letters("/node_modules/"), packageOf(name), letters("/")));
  let lookedUpTo: usize = 0;
  for (;;) {
    const at = indexOf(path.subarray(lookedUpTo), folder.bytes());
    if (at === null) break;
    const above = path.subarray(0, lookedUpTo + at);
    const below = stripPrefixBytes(fileName, above);
    if (below !== null && startsWithText(below, "/")) return true;
    lookedUpTo += at + 1;
  }
  return false;
}

const enum NamedKind {
  ByName,
  File,
  Url,
  Text,
}
type Named =
  | { readonly kind: NamedKind.ByName; readonly value: Question }
  | { readonly kind: NamedKind.File; readonly path: Pinned<Buf>; readonly pathOfCopy: Pinned<Buf> | null }
  | { readonly kind: NamedKind.Url; readonly url: Pinned<Buf>; readonly levels: usize | null }
  | { readonly kind: NamedKind.Text; readonly text: EntryText; readonly levels: usize | null };

class CodeOfWorkers implements Value {
  constructor(
    readonly urls: Inline<Pinned<Vec<SemaAtom>>>,
    readonly texts: Inline<Pinned<Vec<[SemaAtom, SemaAtom | null]>>>,
  ) {}

  static default(): Pinned<CodeOfWorkers> {
    "use inline";
    return new CodeOfWorkers(new Vec<u32>(), new Vec<[u32, u32 | null]>());
  }
}

class Mention implements Value {
  unused: u8 = 0;

  constructor(
    readonly named: Named,
    readonly because: FoundBecause,
    readonly startedAt: [Pinned<Buf>, u32] | null,
    readonly namedBy: NamingLoad | null,
  ) {}

  static ofStart(code: CodeView, file: FileId, start: Pinned<WorkerStart>): Pinned<Mention> | null {
    const ask = (readAs: ReadAs): Named | null => {
      const names = pinned(spellNames(code, file, start.name));
      return names.length !== 0
        ? {
            kind: NamedKind.ByName,
            value: new Question(Buf.of(code.fileName(file)), readAs, names, /* isGuess */ false, start.place === PlaceOfName.Elsewhere),
          }
        : null;
    };
    const form = start.form;
    let named: Named | null;
    switch (form.kind) {
      case WorkerNameFormKind.AsWritten:
        named = ask(ReadAs.EntryPoint);
        break;
      case WorkerNameFormKind.FromOwnFolder:
        named = ask(ReadAs.PathFromOwnFolder);
        break;
      case WorkerNameFormKind.OwnFile:
        named = { kind: NamedKind.File, path: pinned(Buf.of(code.fileName(file))), pathOfCopy: null };
        break;
      case WorkerNameFormKind.Resolved:
        if (form.value === ResolvedForm.Path) {
          named = ask(ReadAs.Require);
          break;
        }
        if (form.value === ResolvedForm.Url || form.value === ResolvedForm.UrlObject) {
          named = ask(ReadAs.Url);
          break;
        }
        unreachable();
      case WorkerNameFormKind.EmbeddedFile: {
        const site = form.value;
        named = findEmbeddedFile(code, file, site);
        break;
      }
    }
    if (named === null) return null;
    const place = start.place;
    return new Mention(
      named,
      place === PlaceOfName.Constructor || place === PlaceOfName.Preload ? FoundBecause.StartsWorker : FoundBecause.MayStartWorker,
      [Buf.of(code.fileName(file)), start.at],
      /* namedBy */ null,
    );
  }
}

class NamedFile implements Value {
  constructor(
    readonly path: Pinned<Buf>,
    readonly writtenDownAs: Pinned<Buf> | null,
  ) {}

  static at(path: Pinned<Buf>): NamedFile {
    return new NamedFile(path, null);
  }
}

class FoundSoFar implements Value {
  constructor(
    readonly asked: Inline<Pinned<HashMap<Question, Pinned<Vec<Pinned<Buf>>>, typeof OfEntryPointsQuestion>>>,
    readonly namedOtherwise: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly urlsRead: Inline<Pinned<HashSet<[Pinned<Buf>, usize | null], typeof OfBufAndMaybeUsize>>>,
    readonly textsInProgram: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly codeOfLevels: Inline<Pinned<Vec<[usize, Pinned<Buf>, Pinned<Buf>]>>>,
    readonly reachInFrontOfDrop: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly entryPoints: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<FoundEntryPoint>]>>>,
    readonly merelyGuessed: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly namedForMoreThanAWorkerThatMayStart: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly namedByMoreThanWorkers: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly namedAsWhatAWorkerMayStart: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly namesWritten: Inline<Pinned<Vec<Pinned<EntryPointPaths>>>>,
    readonly namesAsked: Inline<Pinned<Vec<NameAsked>>>,
    readonly namesLeftOut: Inline<Pinned<Vec<Pinned<NameLeftOut>>>>,
  ) {}

  moved(): FoundSoFar {
    return new FoundSoFar(
      this.asked.moved(),
      this.namedOtherwise.moved(),
      this.urlsRead.moved(),
      this.textsInProgram.moved(),
      this.codeOfLevels.moved(),
      this.reachInFrontOfDrop.moved(),
      this.entryPoints.moved(),
      this.merelyGuessed.moved(),
      this.namedForMoreThanAWorkerThatMayStart.moved(),
      this.namedByMoreThanWorkers.moved(),
      this.namedAsWhatAWorkerMayStart.moved(),
      this.namesWritten.moved(),
      this.namesAsked.moved(),
      this.namesLeftOut.moved(),
    );
  }

  become(this: Pinned<FoundSoFar>, other: FoundSoFar): void {
    this.asked.become(other.asked);
    this.namedOtherwise.become(other.namedOtherwise);
    this.urlsRead.become(other.urlsRead);
    this.textsInProgram.become(other.textsInProgram);
    this.codeOfLevels.become(other.codeOfLevels);
    this.reachInFrontOfDrop.become(other.reachInFrontOfDrop);
    this.entryPoints.become(other.entryPoints);
    this.merelyGuessed.become(other.merelyGuessed);
    this.namedForMoreThanAWorkerThatMayStart.become(other.namedForMoreThanAWorkerThatMayStart);
    this.namedByMoreThanWorkers.become(other.namedByMoreThanWorkers);
    this.namedAsWhatAWorkerMayStart.become(other.namedAsWhatAWorkerMayStart);
    this.namesWritten.become(other.namesWritten);
    this.namesAsked.become(other.namesAsked);
    this.namesLeftOut.become(other.namesLeftOut);
  }

  static default(): Pinned<FoundSoFar> {
    return new FoundSoFar(
      /* asked */ HashMap.default2(OfEntryPointsQuestion),
      /* namedOtherwise */ HashSet.default2(OfBuf),
      /* urlsRead */ HashSet.default2(OfBufAndMaybeUsize),
      /* textsInProgram */ HashSet.default2(OfBuf),
      /* codeOfLevels */ new Vec<[usize, Pinned<Buf>, Pinned<Buf>]>(),
      /* reachInFrontOfDrop */ new Vec<Pinned<Buf>>(),
      /* entryPoints */ new Vec<[Pinned<Buf>, Pinned<FoundEntryPoint>]>(),
      /* merelyGuessed */ HashSet.default2(OfBuf),
      /* namedForMoreThanAWorkerThatMayStart */ HashSet.default2(OfBuf),
      /* namedByMoreThanWorkers */ HashSet.default2(OfBuf),
      /* namedAsWhatAWorkerMayStart */ HashSet.default2(OfBuf),
      /* namesWritten */ new Vec<Pinned<EntryPointPaths>>(),
      /* namesAsked */ new Vec<NameAsked>(),
      /* namesLeftOut */ new Vec<Pinned<NameLeftOut>>(),
    );
  }
}

function namesOnlyWhatReachesNoFile(code: CodeView, file: FileId, builtins: Pinned<ResolvedBuiltins>): boolean {
  const reachesBeyondFile =
    BUILTIN_FLAGS_EVALUATES_TEXT | BUILTIN_FLAGS_RUNS_UNSEEN_CODE | BUILTIN_FLAGS_LOADS_MODULE_BY_NAME | BUILTIN_FLAGS_IS_GLOBAL_OBJECT;
  const isHeldBy = (id: BuiltinId, holder: BuiltinId): boolean => {
    const holders = pinned(new Successors<BuiltinId>(id, given => lookupEntry(given).holder));
    let found: boolean = false;
    for (let next = holders.iteratorNext(); next !== null; next = holders.iteratorNext()) {
      if (next === holder) {
        found = true;
        break;
      }
    }
    return found;
  };
  const mayBeNamed = (given: BuiltinId): boolean => {
    const id = canonicalId(given);
    if (lookupEntry(id).origin === Origin.Engine)
      return (lookupEntry(id).flags & reachesBeyondFile) === 0 && !isHeldBy(id, BuiltinId.Promise);
    return (
      id === BuiltinId.ModuleRequire ||
      (id as BuiltinId) === BuiltinId.ModuleObject ||
      (id as BuiltinId) === BuiltinId.ModuleObjectExports ||
      isHeldBy(id, BuiltinId.Console)
    );
  };
  const hir = code.hir(file);
  const all = code.analysis(file).importSites;
  let holds = hir.stmts.some(x => {
    const kind = x.kind;
    return kind.kind === StmtKindTag.Try || (kind.kind === StmtKindTag.ForOf && kind.isAwait);
  });
  if (!holds) holds = hir.fns.some(x => (x.flags & FLAGS_ASYNC) !== 0);
  let holds2 = holds;
  if (!holds2) {
    holds2 = hir.exprs.some(x => {
      return x.kind.kind === ExprKindTag.Await;
    });
  }
  const holdsHandler =
    holds2 ||
    all.some(x => {
      return x.kind.kind === ImportSiteKindTag.ImportCall;
    });
  let holds3: boolean = !holdsHandler && !builtins.getHandsOnLoaderOfPaths() && !builtins.getLoadsUnknownModules();
  if (holds3) {
    const modules = builtins.getUses().modules;
    holds3 = !(0 < builtins.getUses().modules.length);
  }
  if (!(holds3 && builtins.mentioned.every(x => mayBeNamed(x)))) return false;
  const identBindings = code.bound(file).identBindings();
  let found: boolean = true;
  for (const [name, binding] of identBindings) {
    let holds: boolean;
    switch (binding.kind) {
      case BindingTag.Symbol:
      case BindingTag.CommonJs:
        holds = true;
        break;
      case BindingTag.Arguments: {
        const unit = binding.value;
        holds = unit.kind !== CodeUnitKind.File;
        break;
      }
      case BindingTag.Free:
        holds = builtins.builtinOfExpression(name) !== null;
        break;
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

class FileFinders implements Value {
  constructor(
    readonly tables: [FileFinderTables, FileFinderTables],
    readonly host: CodeHost,
    readonly code: Inline<Lasting<Pinned<CodeOptions>[]>, 2>,
    readonly finders: Inline<Lasting<(FileFinder | null)[]>, 2>,
  ) {}

  finder(this: Pinned<FileFinders>, index: usize): FileFinder {
    const { tables, host } = this;
    const code = this.code[index];
    if (this.finders[index] === null) {
      this.finders[index] = null;
      this.finders[index] = FileFinder.new(at2(tables, index), host, code);
    }
    return this.finders[index]!;
  }

  fromWorkingDirectory(this: Pinned<FileFinders>): FileFinder {
    return this.finder(0);
  }

  fromRootDirectory(this: Pinned<FileFinders>): FileFinder {
    "use inline";
    if (isSame(this.code[0].workingDirectory.bytes(), this.code[1].workingDirectory.bytes())) return this.finder(0);
    return this.finder(1);
  }
}

export function isRelativePath(text: Bytes): boolean {
  "use inline";
  return startsWithText(text, "./") || startsWithText(text, "../");
}

function isBareName(name: Bytes): boolean {
  "use inline";
  return !isRelativePath(name) && !isAbsolute(name);
}

function namesDirectory(text: Bytes): boolean {
  if (
    (text.length >= 1 && text[text.length - 1] === ch("/")) ||
    (text.length >= 2 && text[text.length - 2] === ch("/") && text[text.length - 1] === ch(".")) ||
    (text.length >= 3 && text[text.length - 3] === ch("/") && text[text.length - 2] === ch(".") && text[text.length - 1] === ch("."))
  )
    return true;
  return false;
}

function normalize(relative: Bytes): Vec<Bytes> {
  const kept = pinned(new Vec<Bytes>());
  const iterator = split(relative, letters("/"));
  for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
    if (!(segment.length === 0 || (segment.length === 1 && segment[0] === ch(".")))) {
      if (isText(segment, "..") && kept.length > 0) {
        const last = kept.room[kept.length - 1];
        if (!isText(last, "..")) {
          if (kept.length > 0) kept.pop();
          continue;
        }
      }
      kept.push(segment);
    }
  }
  return kept.moved();
}

export function joinBelowRoot(root: Bytes, levelsAboveRoot: usize, relative: Bytes): Buf {
  const kept = pinned(normalize(relative));
  const all = kept.all();
  let level = 0;
  for (const item of all) {
    if (!isText(item, "..")) break;
    level++;
  }
  const folder = pinned(spellFolderAboveRoot(root, levelsAboveRoot, level));
  const buf = pinned(new Buf());
  let isFirst = true;
  for (let i = level; i < kept.length; i++) {
    if (!isFirst) buf.push(ch("/"));
    isFirst = false;
    buf.add(kept.room[i]);
  }
  return concat(folder.bytes(), buf.bytes());
}

function withoutTrailingSlashes(path: Bytes): Bytes {
  "use inline";
  const end = lastPositionFrom(0, path.length, i => path[i] !== ch("/"));
  return path.subarray(0, end !== null ? end + 1 : 0);
}

/** Returns `text` and what is left of it behind the last folders of the root directory. */
function spellFromRoot(rootDirectory: Bytes, text: Bytes): Vec<Pinned<Buf>> {
  const named = pinned(normalize(text));
  const folders = pinned(normalize(rootDirectory));
  const spelled = pinned(vecOf<Pinned<Buf>>([Buf.of(text)]));
  const end = Math.min(named.length, folders.length + 1);
  for (let count = 1; count < end; count++) {
    if (
      folders.length >= count &&
      isSameList(subarray(folders.room, folders.length - count, folders.length), subarray(named.room, 0, count), (x, y) => isSame(x, y))
    ) {
      const all = pinned(new Buf());
      let isFirst = true;
      for (let i = count; i < named.length; i++) {
        if (!isFirst) all.push(ch("/"));
        isFirst = false;
        all.add(named.room[i]);
      }
      spelled.push(concat(letters("./"), all.bytes()));
    }
  }
  return spelled.moved();
}

export function nameFromWorkingDirectory(relative: Bytes): Buf {
  const list = pinned(normalize(relative));
  const all = pinned(new Buf());
  let isFirst = true;
  for (const item of list.all()) {
    if (!isFirst) all.push(ch("/"));
    isFirst = false;
    all.add(item);
  }
  return concat(letters("./"), all.bytes());
}

function spellRootOfExecutable(paths: PathOptions): Buf {
  "use inline";
  const all = pinned(new Buf());
  all.reserve(paths.modulePrefix.length);
  for (const item of paths.modulePrefix.bytes()) all.push(item === ch("\\") ? ch("/") : item);
  return all.moved();
}

function borrowName(name: [Pinned<Buf>, Pinned<Buf> | null]): [Bytes, Bytes | null] {
  "use inline";
  const buf = name[1];
  return [name[0].bytes(), buf !== null ? buf.bytes() : null];
}

function spellNames(code: CodeView, file: FileId, name: ImportSpecifier): Vec<[Pinned<Buf>, Pinned<Buf> | null]> {
  const textOf2 = (atom: SemaAtom): Pinned<Buf> => Buf.of(code.atoms().bytes(atom));
  const all = code.analysis(file).alternativesOf(name);
  const vec = pinned(new Vec<[Pinned<Buf>, Pinned<Buf> | null]>());
  for (const item of all) {
    let buf: [Pinned<Buf>, Pinned<Buf> | null] | null;
    switch (item.kind) {
      case ImportSpecifierKind.Constant: {
        const text = item.value;
        buf = [textOf2(text), null];
        break;
      }
      case ImportSpecifierKind.Pattern: {
        const { prefix, suffix } = item;
        buf = [textOf2(prefix), textOf2(suffix)];
        break;
      }
      case ImportSpecifierKind.OneOf:
      case ImportSpecifierKind.Unknown:
        buf = null;
        break;
    }
    if (buf === null) continue;
    vec.push(buf);
  }
  return vec.moved();
}

function findLoadedFile(code: CodeView, importer: FileId, site: u32): FileId | null {
  const answers = code.answers(importer);
  if (answers === null) return null;
  const all = answers[0];
  if (site >= all.length) return null;
  const item = all[site];
  if (item.kind === CodeAnswerKind.File) return item.value;
  return null;
}

function findEmbeddedFile(code: CodeView, importer: FileId, site: u32): Named | null {
  const answers = code.answers(importer);
  if (answers === null) return null;
  const all = answers[0];
  if (site >= all.length) return null;
  const item = all[site];
  if (item.kind !== CodeAnswerKind.File) return null;
  const copy_ = item.value;
  return describeEmbeddedFile(code, copy_);
}

function describeEmbeddedFile(code: CodeView, copy_: FileId): Named | null {
  const source = parsedSourceIn(code, copy_);
  if (source === null) return null;
  const isCopy = source.kind.kind === SourceKindTag.Data && source.loader === Loader.File && source.pluginModule === null;
  if (!isCopy) return null;
  const hir = code.hir(copy_);
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  let pathOfCopy: Pinned<Buf> | null = null;
  for (let i = from; i < to; i++) {
    const f = (statement: StmtId): Pinned<Buf> | null => {
      const kind = hir.stmts[statement].kind;
      if (kind.kind !== StmtKindTag.ExportDefault) return null;
      const value = kind.value;
      const kind2 = hir.exprs[value].kind;
      if (kind2.kind === ExprKindTag.String) {
        const path = kind2.value;
        return Buf.of(code.atoms().bytes(path));
      }
      return null;
    };
    const buf = f(stmtIdFrom(all[i]));
    if (buf !== null) {
      pathOfCopy = buf;
      break;
    }
  }
  if (pathOfCopy === null) return null;
  return { kind: NamedKind.File, path: pinned(Buf.of(code.fileName(copy_))), pathOfCopy };
}

function countAsSure(entryPoints: Lasting<[Pinned<Buf>, Pinned<FoundEntryPoint>][]>, key: Bytes): void {
  for (let i = 0; i < entryPoints.length; i++) {
    if (!isSame(entryPoints[i][0].bytes(), key)) continue;
    const entryPoint = entryPoints[i][1];
    if (entryPoint.because === FoundBecause.MayStartWorker) entryPoint.because = FoundBecause.StartsWorker as FoundBecause;
  }
}

function collectNamedWorkers(files: Files, isFollowed: (a: Named) => boolean): Vec<[FileId, ExprId]> {
  const workers = pinned(new Vec<[u32, u32]>());
  const storesPathOfParameter = files.codeGraph.compiledFiles.some(x => {
    const parsedSource = parsedSourceIn(new FilesAsCodeView(files), x);
    return parsedSource !== null && parsedSource.contents.storesPathOfParameter;
  });
  for (const file of files.codeGraph.compiledFiles) {
    const source = parsedSourceIn(new FilesAsCodeView(files), file);
    if (source === null) continue;
    const contents = source.contents;
    const losesPaths = storesPathOfParameter && files.bound(file).importMetaMayBeModified();
    for (const workerStart of contents.workerStarts.all()) {
      if (workerStart.place !== PlaceOfName.Constructor) continue;
      const alternativesOf = filesAnalysis(files, file).alternativesOf(workerStart.name);
      const hasUnknownName =
        workerStart.form.kind !== WorkerNameFormKind.OwnFile && alternativesOf.some(x => x.kind === ImportSpecifierKind.Unknown);
      if (!(!hasUnknownName && !(workerStart.isOnTrust && losesPaths))) continue;
      const ofStart = Mention.ofStart(new FilesAsCodeView(files), file, workerStart);
      if (!(ofStart !== null && isFollowed(ofStart.named))) continue;
      workers.push([file, workerStart.at]);
    }
    for (const knownCodeWorker of contents.knownCodeWorkers.all()) workers.push([file, knownCodeWorker]);
  }
  return workers.moved();
}

/** Returns the constructions with known names, for a load that looks for no entry points. */
export function findNamedWorkers(files: Files): Vec<[FileId, ExprId]> {
  "use inline";
  return collectNamedWorkers(files, given => true);
}

/** False where `EntryPointFinder.collectMentions()` finds nothing in `file`. */
function mayMention(code: CodeView, file: FileId): boolean {
  const analysis = code.analysis(file);
  if (analysis.namesFromDataFiles.length !== 0 || analysis.namesResolvedFromListedFolders.length !== 0) return true;
  const source = parsedSourceIn(code, file);
  if (source === null) return false;
  const contents = source.contents;
  const names = contents.names;
  return (
    contents.namesWorkerConstructor ||
    contents.startsWorkerOutOfSight ||
    contents.handsWorkerConstructorOn ||
    source.loader === Loader.File ||
    contents.workerStarts.length !== 0 ||
    contents.urlsWithCode.length !== 0 ||
    contents.textsBehindObjectUrls.length !== 0 ||
    names.soughtFromUnknownFolders.length !== 0 ||
    names.writtenArmsOfUnknownNames.length !== 0 ||
    names.guessedArms.length !== 0 ||
    names.armsOfMakersCalledFirst.length !== 0 ||
    names.followedNames.length !== 0 ||
    names.underParameters.length !== 0
  );
}

export class EntryPointFinder implements Value {
  readonly realRootAt: Inline<Lasting<(Pinned<Buf> | null)[]>, 1>;

  get realRoot(): Pinned<Buf> | null {
    return this.realRootAt[0];
  }

  set realRoot(x: Pinned<Buf> | null) {
    this.realRootAt[0] = x;
  }

  constructor(
    readonly input: FinderInput,
    readonly codeFromRoot: Inline<Pinned<CodeOptions>>,
    realRoot: Pinned<Buf> | null,
    readonly isCaseSensitive: boolean,
    readonly found: Inline<Pinned<GuardedBy<Pinned<FoundSoFar>, FoundSoFar>>>,
  ) {
    this.realRootAt = [realRoot];
  }

  static new(input: FinderInput): Pinned<EntryPointFinder> {
    const base = pinned(input.code.clone());
    const codeFromRoot = pinned(
      new CodeOptions(
        /* workingDirectory */ fromNative(input.options.paths.rootDirectory.bytes()),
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
        base.mocksAnyFile,
        base.followsPathsToFunctionsOfOtherFiles,
        base.buildsExecutable,
        base.entryPointsThatRunFirst.moved(),
        base.ignoresDeclaredSideEffects,
        base.looksForTypeErrors,
        base.checksDependencySources,
      ),
    );
    const isCaseSensitive = input.host.isCaseSensitive();
    const found = GuardedBy.new<Pinned<FoundSoFar>, FoundSoFar>(FoundSoFar.default());
    return new EntryPointFinder(input, codeFromRoot.moved(), /* realRoot */ null, isCaseSensitive, found.moved());
  }

  keyOf(this: Pinned<EntryPointFinder>, path: Bytes): Buf {
    const cow = toPath(path, this.isCaseSensitive);
    const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
    return buf.moved();
  }

  noteFilesThatWorkerMayStart(this: Pinned<EntryPointFinder>, found: Pinned<FoundSoFar>): void {
    const namedForMore = found.namedForMoreThanAWorkerThatMayStart;
    const all = found.entryPoints.all();
    const mayStart = pinned(new Vec<Pinned<Buf>>());
    for (const item of all) {
      if (item[1].because !== FoundBecause.MayStartWorker) continue;
      if (namedForMore.has(item[0])) continue;
      const sourcePath = item[1].sourcePath;
      if (!isInNodeModules(sourcePath.bytes())) continue;
      mayStart.push(sourcePath.clone());
    }
    this.input.host.noteFilesOfPackagesThatWorkerMayStart(mayStart.all());
  }

  filterFiles(this: Pinned<EntryPointFinder>, code: CodeView, isWanted: (a: FileId) => boolean): Vec<FileId> {
    const host = this.input.host;
    const inParallel = (count: usize, work: (a: usize) => void): void => {
      host.parallel(count, work);
    };
    return filterEach(code.compiledFiles(), inParallel, isWanted);
  }

  collectMentions(this: Pinned<EntryPointFinder>, code: CodeView, found: Pinned<FoundSoFar>): Vec<Pinned<Mention>> {
    const mentions = pinned(new Vec<Pinned<Mention>>());
    let namesWorkerConstructor: boolean = false;
    let startsOutOfSight: boolean = false;
    const embedded = pinned(new Vec<u32>());
    const starts = pinned(new Vec<[u32, Pinned<WorkerStart>]>());
    const codeOfWorkers = pinned(
      new BTreeMap<usize | null, Pinned<CodeOfWorkers>>(
        new Vec<Pinned<Vec<usize | null>>>(),
        new Vec<Pinned<Vec<Pinned<CodeOfWorkers>>>>(),
        0,
      ),
    );
    const loads = pinned(HashMap.default2<[SemaAtom, u32], Pinned<Vec<[FileId, boolean]>>, typeof OfAtomAtomAndU32>(OfAtomAtomAndU32));
    const sought = pinned(HashSet.default2<[SemaAtom, boolean], typeof OfAtomAtomAndBoolean>(OfAtomAtomAndBoolean));
    for (const file of pinned(this.filterFiles(code, (file2): boolean => mayMention(code, file2))).all()) {
      const analysis = code.analysis(file);
      const namesFromDataFiles = analysis.namesFromDataFiles;
      for (const [name, argument, isGuess] of namesFromDataFiles) {
        const site = analysis.importSites.find(item => item.specifierNode === argument) ?? null;
        const x: boolean | null =
          site !== null
            ? site.kind.kind === ImportSiteKindTag.Require ||
              site.kind.kind === ImportSiteKindTag.ImportMetaRequire ||
              (site.kind.kind !== ImportSiteKindTag.ImportCall && null)
            : null;
        const ways: Lasting<(boolean | null)[]> =
          x === null && isGuess ? [true, false] : x !== null && x ? [true] : x !== null && !x ? [false] : [null];
        for (const way of ways) {
          mentions.push(
            new Mention(
              {
                kind: NamedKind.ByName,
                value: new Question(
                  Buf.of(code.fileName(file)),
                  way !== null && way ? ReadAs.Require : ReadAs.Import,
                  vecOf<[Pinned<Buf>, Pinned<Buf> | null]>([[Buf.of(code.atoms().bytes(name)), null]]),
                  isGuess,
                  /* isWrittenElsewhere */ false,
                ),
              },
              FoundBecause.NamedByData,
              /* startedAt */ null,
              /* namedBy */ way !== null
                ? new NamingLoad(file, /* writtenIn */ file, /* requires */ way, isGuess, /* mayBeLeftOut */ isGuess)
                : null,
            ),
          );
        }
      }
      const listed = analysis.namesResolvedFromListedFolders;
      for (const ofSite of chunkByList(listed, (one, next) => one[2] === next[2])) {
        const ownFolder = this.input.host.directoryOf(code.fileName(file));
        const folders = pinned(new Vec<Pinned<Buf>>());
        folders.reserve(ofSite.length);
        for (const item of ofSite) {
          folders.push(joinUnrooted(cowDeref_U8s(ownFolder), cowDeref_U8s(normalizeSlashes(code.atoms().bytes(item[1])))));
        }
        const name = code.atoms().bytes(ofSite[0][0]);
        const host = this.input.host;
        const package_: Bytes | null = isPackagePath(name) ? packageOf(name) : null;
        const holdsPackage = (folder: Bytes): boolean =>
          package_ !== null && host.isDir(concat(folder, letters("/node_modules/"), package_).bytes());
        const answersFromAbove = (folder: Bytes): boolean => {
          const above = pinned(
            new Successors<Bytes>(folder, given => {
              const end: usize | null = immutableLastIndexOfChar(given, ch("/"));
              if (end === null) return null;
              return end > 0 ? given.subarray(0, end) : null;
            }),
          );
          if (!!holdsPackage(folder)) return false;
          const iterator: Pinned<Successors<Bytes>> = above;
          let holds: boolean = false;
          let count = 0;
          for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
            if (!(count++ >= 1)) continue;
            if (holdsPackage(next)) {
              holds = true;
              break;
            }
          }
          return holds;
        };
        if (!folders.all().every(x => host.isDir(x.bytes()) && !answersFromAbove(x.bytes()))) {
          const findFrom = (folder: Pinned<Buf>): Pinned<Buf> | null => host.findFileThatRequireFinds(folder.bytes(), name);
          const holdsIt = (folder: Pinned<Buf>): boolean =>
            host.isDir(folder.bytes()) && (package_ === null || holdsPackage(folder.bytes()));
          const bufs: Lasting<Pinned<Buf>[]> = folders.all();
          let buf: Pinned<Buf> | null = null;
          for (const buf2 of bufs) {
            const buf3 = findFrom(buf2);
            if (buf3 !== null) {
              buf = buf3;
              break;
            }
          }
          const found = buf;
          if (found !== null) {
            const bufs: Lasting<Pinned<Buf>[]> = folders.all();
            let buf: Pinned<Buf> | null = null;
            for (const buf2 of bufs) {
              if (!holdsIt(buf2)) continue;
              const buf3 = findFrom(buf2);
              if (buf3 !== null) {
                buf = buf3;
                break;
              }
            }
            const foundThere = buf;
            const file2 = pinned(Buf.of(code.fileName(file)));
            const writtenAt = ofSite[0][2];
            const isFoundInListedFoldersAlone = foundThere !== null && isSame(foundThere.bytes(), found.bytes());
            host.noteResolveWhoseFoldersBringNothing(
              new ResolveWhoseFoldersBringNothing(file2, writtenAt, found, isFoundInListedFoldersAlone),
            );
          }
          continue;
        }
        for (const folder of folders.all()) {
          mentions.push(
            new Mention(
              {
                kind: NamedKind.ByName,
                value: new Question(
                  /* fileName */ concat(folder.bytes(), letters("/asker")),
                  ReadAs.Require,
                  vecOf<[Pinned<Buf>, Pinned<Buf> | null]>([[Buf.of(name), null]]),
                  /* isGuess */ false,
                  /* isWrittenElsewhere */ false,
                ),
              },
              FoundBecause.NamedByData,
              /* startedAt */ null,
              /* namedBy */ null,
            ),
          );
        }
      }
      const source = parsedSourceIn(code, file);
      if (source !== null) {
        const contents = source.contents;
        namesWorkerConstructor ||= contents.namesWorkerConstructor;
        startsOutOfSight ||= contents.startsWorkerOutOfSight || contents.handsWorkerConstructorOn;
        if (source.loader === Loader.File) embedded.push(file);
        for (const workerStart of contents.workerStarts.all()) {
          starts.push([file, workerStart]);
        }
        const levels = this.input.host.levelsOfText(code.fileName(file));
        const result = placeOf<usize | null>(codeOfWorkers.keys.all(), levels, optionUsizeCmp);
        const held = new BtreeMapEntry<usize | null, Pinned<CodeOfWorkers>>(codeOfWorkers, result, levels).orInsertWith(() => {
          return CodeOfWorkers.default();
        });
        held.urls.add(contents.urlsWithCode.all());
        held.texts.add(contents.textsBehindObjectUrls.all());
        for (const value of contents.names.soughtFromUnknownFolders.all()) {
          sought.insert(value);
        }
        const all = contents.names.writtenArmsOfUnknownNames.all();
        const contentsAll = contents.names.guessedArms.all();
        const all2 = contents.names.armsOfMakersCalledFirst.all();
        const all3 = contents.names.followedNames.all();
        {
          {
            {
              for (const [name, requires] of all) {
                mentions.push(
                  new Mention(
                    {
                      kind: NamedKind.ByName,
                      value: new Question(
                        Buf.of(code.fileName(file)),
                        requires ? ReadAs.Require : ReadAs.Import,
                        vecOf<[Pinned<Buf>, Pinned<Buf> | null]>([[Buf.of(code.atoms().bytes(name)), null]]),
                        /* isGuess */ false,
                        /* isWrittenElsewhere */ false,
                      ),
                    },
                    FoundBecause.WrittenInArm,
                    /* startedAt */ null,
                    /* namedBy */ new NamingLoad(file, /* writtenIn */ file, requires, /* isGuess */ false, /* mayBeLeftOut */ false),
                  ),
                );
              }
              for (const item of contentsAll) {
                mentions.push(
                  new Mention(
                    {
                      kind: NamedKind.ByName,
                      value: new Question(
                        Buf.of(code.fileName(file)),
                        ReadAs.Require,
                        /* names */ vecOf<[Pinned<Buf>, Pinned<Buf> | null]>([[Buf.of(code.atoms().bytes(item)), null]]),
                        /* isGuess */ true,
                        /* isWrittenElsewhere */ false,
                      ),
                    },
                    FoundBecause.WrittenInArm,
                    /* startedAt */ null,
                    /* namedBy */ new NamingLoad(
                      file,
                      /* writtenIn */ file,
                      /* requires */ true,
                      /* isGuess */ true,
                      /* mayBeLeftOut */ true,
                    ),
                  ),
                );
              }
            }
            for (const item of all2) {
              mentions.push(
                new Mention(
                  {
                    kind: NamedKind.ByName,
                    value: new Question(
                      Buf.of(code.fileName(file)),
                      ReadAs.Require,
                      /* names */ vecOf<[Pinned<Buf>, Pinned<Buf> | null]>([[Buf.of(code.atoms().bytes(item)), null]]),
                      /* isGuess */ false,
                      /* isWrittenElsewhere */ false,
                    ),
                  },
                  FoundBecause.WrittenInArm,
                  /* startedAt */ null,
                  /* namedBy */ new NamingLoad(
                    file,
                    /* writtenIn */ file,
                    /* requires */ true,
                    /* isGuess */ true,
                    /* mayBeLeftOut */ false,
                  ),
                ),
              );
            }
          }
          for (const [name, requires] of all3) {
            mentions.push(
              new Mention(
                {
                  kind: NamedKind.ByName,
                  value: new Question(
                    Buf.of(code.fileName(file)),
                    requires ? ReadAs.Require : ReadAs.Import,
                    vecOf<[Pinned<Buf>, Pinned<Buf> | null]>([[Buf.of(code.atoms().bytes(name)), null]]),
                    /* isGuess */ false,
                    /* isWrittenElsewhere */ false,
                  ),
                },
                FoundBecause.WrittenInArm,
                /* startedAt */ null,
                /* namedBy */ new NamingLoad(file, /* writtenIn */ file, requires, /* isGuess */ true, /* mayBeLeftOut */ false),
              ),
            );
          }
        }
        for (const load of contents.names.underParameters.all()) {
          const fileIds = loads.getOrInsertWith([load.property, load.place], () => new Vec<[u32, boolean]>());
          let holds: boolean = false;
          if (fileIds.length > 0) {
            const fileId = fileIds.room[fileIds.length - 1];
            holds = fileId[0] === file && fileId[1] === load.requires;
          }
          if (!holds) fileIds.push([file, load.requires]);
        }
      }
    }
    const passesTexts = (file: FileId): boolean => {
      const source = parsedSourceIn(code, file);
      return source !== null && source.contents.names.textsPassedToProperties.length !== 0;
    };
    const callers = loads.rows.keys.length === 0 ? pinned(new Vec<u32>()) : pinned(this.filterFiles(code, passesTexts));
    const all = callers.all();
    const loaders = pinned(HashMap.default2<[SemaAtom, u32, FileId], Pinned<Vec<boolean>>, typeof OfU32AndU32AndU32>(OfU32AndU32AndU32));
    const iterator: Pinned<MapIter<[SemaAtom, u32], Pinned<Vec<[FileId, boolean]>>, Pinned<Vec<[FileId, boolean]>>>> = loads.iter<
      Pinned<Vec<[FileId, boolean]>>,
      Pinned<Vec<[FileId, boolean]>>
    >();
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const property = next[0][0];
      const place = next[0][1];
      const underName = next[1];
      const all = underName.all();
      for (const [file, requires] of all) {
        const x = loaders.getOrInsertWith([property, place, file], () => new Vec<boolean>());
        x.push(requires);
      }
    }
    const seen = pinned(
      HashSet.default2<[SemaAtom, u32, SemaAtom, FileId | null], typeof OfU32AndU32AndU32AndMaybeU32>(OfU32AndU32AndU32AndMaybeU32),
    );
    for (const part of all) {
      const f = (file: FileId): [FileId, ParsedSource] | null => {
        const parsedSource = parsedSourceIn(code, file);
        if (parsedSource === null) return null;
        return [file, parsedSource];
      };
      const fileId = f(part);
      if (fileId === null) continue;
      const caller = fileId[0];
      const source = fileId[1];
      for (const textsPassedToProperty of source.contents.names.textsPassedToProperties.all()) {
        const { property, place } = textsPassedToProperty;
        if (!loads.has([property, place])) {
          continue;
        }
        const site = textsPassedToProperty.loadedAt;
        const called = site !== null ? findLoadedFile(code, caller, site) : null;
        const isWhole = textsPassedToProperty.loadedAt !== null && property === exports;
        if (
          (textsPassedToProperty.loadedAt !== null && called === null) ||
          !seen.insert([property, place, textsPassedToProperty.text, called])
        )
          continue;
        const vec = pinned(new Vec<[u32, boolean]>());
        const goneThrough = pinned(new Vec<u32>());
        let next: FileId | null = called;
        for (;;) {
          const file = next;
          if (!(file !== null && !goneThrough.all().includes(file))) break;
          goneThrough.push(file);
          const x = loaders.lookUp([property, place, file]);
          const all: Lasting<Pinned<Vec<boolean>>[]> = x !== undefined ? [x] : [];
          for (const part of all) {
            for (const item of part.all()) {
              vec.push([file, item]);
            }
          }
          const source = parsedSourceIn(code, file);
          const site: u32 | null = source !== null ? source.contents.names.wholeExportsAt : null;
          next = site !== null ? findLoadedFile(code, file, site) : null;
        }
        const isGuess = vec.length === 0 && !isWhole;
        if (isGuess) {
          const x = loads.lookUp([property, place]);
          const all: Lasting<Pinned<Vec<[u32, boolean]>>[]> = x !== undefined ? [x] : [];
          for (const part of all) {
            for (const item of part.all()) {
              vec.push(item);
            }
          }
        }
        sharedSortUnstable_FileIdAndBool(vec.all());
        vec.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
        const all = vec.all();
        for (const [file, requires] of all) {
          mentions.push(
            new Mention(
              {
                kind: NamedKind.ByName,
                value: new Question(
                  Buf.of(code.fileName(file)),
                  requires ? ReadAs.Require : ReadAs.Import,
                  /* names */ vecOf<[Pinned<Buf>, Pinned<Buf> | null]>([[Buf.of(code.atoms().bytes(textsPassedToProperty.text)), null]]),
                  isGuess,
                  /* isWrittenElsewhere */ false,
                ),
              },
              FoundBecause.PassedForParameter,
              /* startedAt */ null,
              /* namedBy */ new NamingLoad(file, /* writtenIn */ caller, requires, isGuess, /* mayBeLeftOut */ false),
            ),
          );
        }
      }
    }
    const callers2: Lasting<FileId[]> = sought.all.length === 0 ? [] : code.compiledFiles();
    const folders = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const file of callers2) {
      const fileName = code.fileName(file);
      const end = immutableLastIndexOfChar(fileName, ch("/")) ?? 0;
      if (!folders.insert(fileName.subarray(0, end))) continue;
      const iterator: Pinned<SetIter<[SemaAtom, boolean]>> = new SetIter<[SemaAtom, boolean]>(sought.all.all(), 0);
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const name = next[0];
        const requires = next[1];
        mentions.push(
          new Mention(
            {
              kind: NamedKind.ByName,
              value: new Question(
                Buf.of(fileName),
                requires ? ReadAs.Require : ReadAs.Import,
                vecOf<[Pinned<Buf>, Pinned<Buf> | null]>([[Buf.of(code.atoms().bytes(name)), null]]),
                /* isGuess */ false,
                /* isWrittenElsewhere */ false,
              ),
            },
            FoundBecause.PassedForParameter,
            /* startedAt */ null,
            /* namedBy */ null,
          ),
        );
      }
    }
    if (namesWorkerConstructor) {
      const isElsewhere = (it: [FileId, Pinned<WorkerStart>]): boolean => it[1].place === PlaceOfName.Elsewhere;
      const workerStarts = starts.all();
      const yes = pinned(new Vec<[u32, Pinned<WorkerStart>]>());
      const no = pinned(new Vec<[u32, Pinned<WorkerStart>]>());
      for (const workerStart of workerStarts) {
        if (isElsewhere(workerStart)) {
          yes.push(workerStart);
        } else {
          no.push(workerStart);
        }
      }
      for (const item of no.all()) {
        const ofStart = Mention.ofStart(code, item[0], item[1]);
        if (ofStart === null) continue;
        mentions.push(ofStart);
      }
      if (startsOutOfSight) {
        for (const ye of yes.all()) {
          const ofStart = Mention.ofStart(code, ye[0], ye[1]);
          if (ofStart === null) continue;
          mentions.push(ofStart);
        }
        for (const item of embedded.all()) {
          const named = describeEmbeddedFile(code, item);
          if (named === null) continue;
          mentions.push(new Mention(named, FoundBecause.MayStartWorker, /* startedAt */ null, /* namedBy */ null));
        }
      }
      const all = codeOfWorkers.keys.all();
      const vec = pinned(new Vec<usize | null>());
      for (const part of all) {
        for (const item of part.all()) {
          vec.push(item);
        }
      }
      reversePart(vec.room, 0, vec.length);
      const codeOfWorkerss = codeOfWorkers.values.all();
      const all2 = pinned(new Vec<Pinned<CodeOfWorkers>>());
      for (const part of codeOfWorkerss) {
        for (const item of part.all()) {
          all2.push(item);
        }
      }
      reversePart(all2.room, 0, all2.length);
      const iterator: Pinned<IntoIter<usize | null, Pinned<CodeOfWorkers>>> = new IntoIter<usize | null, Pinned<CodeOfWorkers>>(
        vec.moved(),
        all2.moved(),
      );
      for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
        const levels: usize | null = next[0];
        const held = next[1];
        const room = pinned(this.mentionCodeOfWorkers(code, found, levels, held));
        mentions.add(room.all());
        room.length = 0;
      }
    }
    // A name made at run time gets the module that a written URL has loaded. With =strict it gets none.
    if (!this.isStrict()) {
      for (const item of pinned(this.input.host.getDataUrlsInProgram()).all()) {
        mentions.push(
          new Mention({ kind: NamedKind.Url, url: item, levels: null }, FoundBecause.NamedByData, /* startedAt */ null, /* namedBy */ null),
        );
      }
    }
    if (!this.input.options.load.runsTests) {
      for (const item of pinned(findFilesFollowedFurtherThanBundler(code)).all()) {
        mentions.push(
          new Mention(
            { kind: NamedKind.File, path: item, pathOfCopy: null },
            FoundBecause.FollowedFurtherThanBundler,
            /* startedAt */ null,
            /* namedBy */ null,
          ),
        );
      }
    }
    mentions.retain((mention): boolean => {
      const named = mention.named;
      if (named.kind === NamedKind.ByName) {
        const question = named.value;
        return !found.asked.has(question);
      }
      return true;
    });
    return mentions.moved();
  }

  isStrict(this: Pinned<EntryPointFinder>): boolean {
    "use inline";
    const level = this.input.options.aot.codeGenerationFromStrings;
    return level === CodeGenerationFromStrings.Strict;
  }

  mentionCodeOfWorkers(
    this: Pinned<EntryPointFinder>,
    code: CodeView,
    found: Pinned<FoundSoFar>,
    levels: usize | null,
    codeOfWorkers: Pinned<CodeOfWorkers>,
  ): Vec<Pinned<Mention>> {
    // With =strict no Worker starts from text.
    if (this.isStrict()) return new Vec<Pinned<Mention>>();
    const { urls, texts } = codeOfWorkers;
    const isUnread = (name: Bytes): boolean => {
      const value = pinned(Buf.of(name));
      const state = fxBuildHasherBuildHasher();
      state.writeUsize(value.length);
      state.write(value.bytes());
      state.writeIsize(bitOf(levels !== null));
      if (levels !== null) state.writeUsize(levels);
      return !(
        found.urlsRead.places.find(state.finish(), i => {
          const item = found.urlsRead.all.room[i];
          const buffer = item[0];
          return isSame(buffer.bytes(), value.bytes()) && item[1] === levels;
        }) !== null
      );
    };
    const all = urls.all();
    const bytes = (text: SemaAtom): Bytes => code.atoms().bytes(text);
    const textsAll = texts.all();
    const vec = pinned(new Vec<Pinned<Mention>>());
    for (const item of all) {
      const url = code.atoms().bytes(item);
      if (!isUnread(url)) continue;
      const saidByObject = this.input.host.writeUrl(url);
      const bufs: Lasting<(Pinned<Buf> | null)[]> = [Buf.of(url), saidByObject];
      for (const buf of bufs) {
        if (buf === null) continue;
        vec.push(
          new Mention({ kind: NamedKind.Url, url: buf, levels }, FoundBecause.StartsWorker, /* startedAt */ null, /* namedBy */ null),
        );
      }
    }
    for (const item of textsAll) {
      const host = this.input.host;
      const bytes2 = bytes(item[0]);
      const atom = item[1];
      const text = host.nameTextOfBlob(bytes2, atom !== null ? bytes(atom) : null);
      if (text === null) continue;
      if (!isUnread(text.name.bytes())) continue;
      vec.push(new Mention({ kind: NamedKind.Text, text, levels }, FoundBecause.StartsWorker, /* startedAt */ null, /* namedBy */ null));
    }
    return vec.moved();
  }

  mentionCodeThatHoldsPathsAboveRoot(
    this: Pinned<EntryPointFinder>,
    code: CodeView,
    found: Pinned<FoundSoFar>,
    levels: usize,
  ): Vec<Pinned<Mention>> {
    const holdsCode = (file: FileId): boolean => {
      const source = parsedSourceIn(code, file);
      return source !== null && source.contents.codeByLevelsAboveRoot.length !== 0;
    };
    const all = this.filterFiles(code, holdsCode).all();
    const ofLevels = CodeOfWorkers.default();
    for (const part of all) {
      const parsedSource = parsedSourceIn(code, part);
      if (parsedSource === null) continue;
      for (const item of parsedSource.contents.codeByLevelsAboveRoot.all()) {
        if (item[0] !== levels) continue;
        const [, text, type] = item;
        if (type === undefined) ofLevels.urls.push(text);
        else ofLevels.texts.push([text, type]);
      }
    }
    return this.mentionCodeOfWorkers(code, found, levels, ofLevels);
  }

  settleLevelsAboveRoot(
    this: Pinned<EntryPointFinder>,
    code: CodeView,
    found: Pinned<FoundSoFar>,
  ): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Mention>>>] {
    const host = this.input.host;
    const settled = host.getLevelsAboveRoot();
    const highest = host.getHighestLevelNamed();
    const named = highest === 0 ? 0 : highest + 1;
    if (found.codeOfLevels.length === 0 && settled === null && named === 0) return [new Vec<Pinned<Buf>>(), new Vec<Pinned<Mention>>()];
    const counted = countLevelsAboveRoot(code, this.input.options.paths);
    if (found.codeOfLevels.length === 0 && settled === null && named <= counted)
      return [new Vec<Pinned<Buf>>(), new Vec<Pinned<Mention>>()];
    const levels = Math.max(Math.max(counted, named), settled ?? 0);
    host.settleLevelsAboveRoot(levels);
    const all = found.codeOfLevels.taken().all();
    const yes = pinned(new Vec<[usize, Pinned<Buf>, Pinned<Buf>]>());
    const no = pinned(new Vec<[usize, Pinned<Buf>, Pinned<Buf>]>());
    for (const item of all) {
      if (item[0] === levels) yes.push(item);
      else no.push(item);
    }
    found.codeOfLevels.become(yes);
    const compiledFiles = code.compiledFiles();
    if (no.length === 0) {
      const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
      for (const compiledFile of compiledFiles) {
        const value = code.fileName(compiledFile);
        set.insert(value);
      }
      const lost =
        found.reachInFrontOfDrop
          .taken()
          .all()
          .find(item => !set.has(item.bytes())) ?? null;
      if (lost !== null) host.noteFileLostWithTextsOfOtherLevels(lost);
    } else {
      const vec = pinned(new Vec<Pinned<Buf>>());
      for (const compiledFile of compiledFiles) {
        const fileName = code.fileName(compiledFile);
        if (host.levelsOfText(fileName) !== null) continue;
        vec.push(Buf.of(fileName));
      }
      found.reachInFrontOfDrop.become(vec);
    }
    const bufs = no.all();
    for (const [, name] of bufs) found.textsInProgram.remove_10(name);
    const noBufs = no.all();
    const dropped = pinned(new Vec<Pinned<Buf>>());
    dropped.reserve(noBufs.length);
    for (const noBuf of noBufs) dropped.push(noBuf[2]);
    const mentions = pinned(this.mentionCodeThatHoldsPathsAboveRoot(code, found, levels));
    return [dropped, mentions];
  }

  buildsOutsideRoot(this: Pinned<EntryPointFinder>): boolean {
    "use inline";
    return (
      !this.input.options.aot.runsInPlace && !isSame(this.input.code.workingDirectory.bytes(), this.codeFromRoot.workingDirectory.bytes())
    );
  }

  lookFrom(this: Pinned<EntryPointFinder>, directory: Bytes, names: Lasting<[Bytes, Bytes | null][]>): Vec<Pinned<Buf>> {
    const { host, code } = this.input;
    if (names.length === 0) return new Vec<Pinned<Buf>>();
    return (resolveNamesKnownInPart(new LoadHostAsCodeHost(host), code, directory, names) ?? pinned(new Vec<Pinned<Buf>>())).moved();
  }

  findFileWrittenAsEntryPoint(
    this: Pinned<EntryPointFinder>,
    finders: Pinned<FileFinders>,
    fileName: Bytes,
    text: Bytes,
  ): NamedFile | null {
    const { aot, paths } = this.input.options;
    const fromHere = (written: Bytes): Pinned<Buf> | null => finders.fromWorkingDirectory().findEntryPoint(written);
    const fromRoot = (written: Bytes): Pinned<Buf> | null => finders.fromRootDirectory().findEntryPoint(written);
    const isBare = isBareName(text);
    if (aot.runsInPlace) {
      if (isBare) {
        const root = fromRoot(text);
        return root !== null ? NamedFile.at(root) : null;
      }
      const here = fromHere(text);
      return here !== null ? NamedFile.at(here) : null;
    }
    const root = pinned(spellRootOfExecutable(paths));
    const levels = countFolders(paths.rootDirectory.bytes());
    const isWrittenDown = !namesDirectory(text);
    const onDisk = this.input.host.findFileNamedAsInExecutable(fileName, text);
    if (onDisk !== null) {
      const starts = startsWithText(text, "file:");
      let path: Pinned<Buf>;
      if (starts) {
        const fileUrl = readFileUrl(text);
        if (fileUrl === null) return null;
        path = fileUrl;
      } else {
        path = Buf.of(text);
      }
      const belowRoot = stripPrefixBytes(path.bytes(), root.bytes());
      let writtenDownAs: Pinned<Buf>;
      if (belowRoot !== null) {
        writtenDownAs = joinBelowRoot(root.bytes(), levels, belowRoot);
      } else {
        const readBy = this.input.host.levelsAboveRootSeenFrom(fileName);
        writtenDownAs = spellWithOtherLevels(root.bytes(), path.bytes(), readBy, levels);
      }
      const here = fromHere(onDisk.bytes());
      if (here === null) return null;
      return new NamedFile(here, isWrittenDown ? writtenDownAs : null);
    }
    if (!isBare && !isRelativePath(text)) {
      const here = fromHere(text);
      return here !== null ? NamedFile.at(here) : null;
    }
    const belowRoot = fromRoot(text);
    const x = isWrittenDown && this.buildsOutsideRoot();
    let elsewhere: Pinned<Buf> | null;
    if (x) {
      const here = fromHere(text);
      elsewhere = here !== null && !(belowRoot !== null && isSame(belowRoot.bytes(), here.bytes())) ? here : null;
    } else {
      elsewhere = null;
    }
    const isFromHere = elsewhere !== null;
    const path = elsewhere ?? belowRoot;
    if (path === null) return null;
    if (!isWrittenDown) return NamedFile.at(path);
    const find = (written: Bytes): Pinned<Buf> | null => {
      if (isFromHere) return fromHere(written);
      return fromRoot(written);
    };
    let isOfPackage = isBare;
    if (isOfPackage) {
      const concat2 = find(concat(letters("./"), text).bytes());
      isOfPackage = !(concat2 !== null && isSame(concat2.bytes(), path.bytes()));
    }
    const lookedFor = isOfPackage ? pinned(concat(letters("node_modules/"), text)) : pinned(Buf.of(text));
    const writtenDownAs = isFromHere
      ? pinned(nameFromWorkingDirectory(lookedFor.bytes()))
      : pinned(joinBelowRoot(root.bytes(), levels, lookedFor.bytes()));
    return new NamedFile(path, writtenDownAs);
  }

  liesInRoot(this: Pinned<EntryPointFinder>, path: Bytes): boolean {
    const root = this.codeFromRoot.workingDirectory.bytes();
    makeOnce(this.realRootAt, 0, () => pinned(this.input.host.realpath(root)));
    const realRoot = this.realRootAt[0]!;
    const realPath = pinned(this.input.host.realpath(path));
    const all: Lasting<Bytes[]> = [path, realPath.bytes()];
    return all.every(x => {
      const path = pinned(this.keyOf(x));
      const bytess: Lasting<Bytes[]> = [root, realRoot.bytes()];
      return bytess.some(x => {
        const root = pinned(this.keyOf(withoutTrailingSlashes(x)));
        const rest = stripPrefixBytes(path.bytes(), root.bytes());
        return rest !== null && startsWithText(rest, "/");
      });
    });
  }

  /**
   * Finds the file of the root directory that a relative text is the name of, whatever the working directory is. A file that
   * the program holds already may lie elsewhere.
   */
  findFileInRoot(
    this: Pinned<EntryPointFinder>,
    code: CodeView,
    finders: Pinned<FileFinders>,
    mention: Pinned<NameLeftOut>,
    namesLeftOut: Pinned<Vec<Pinned<NameLeftOut>>>,
  ): NamedFile | null {
    const text = mention.name.bytes();
    const paths = this.input.options.paths;
    const fromRoot = finders.fromRootDirectory();
    const mayLeadTo = (path: Bytes): boolean => {
      const key = pinned(this.keyOf(path));
      const all = code.compiledFiles();
      return (
        this.liesInRoot(path) ||
        all.some(x => {
          const buffer = pinned(this.keyOf(code.fileName(x)));
          return isSame(buffer.bytes(), key.bytes());
        })
      );
    };
    const root = pinned(fromNative(paths.rootDirectory.bytes()));
    const spellings = pinned(spellFromRoot(root.bytes(), text));
    const all = code.entryPoints();
    const main = all.length > 0 ? all[0] : null;
    const main2 = main !== null ? this.input.host.directoryOf(code.fileName(main)) : null;
    if (main2 !== null) spellings.push(concat(cowDeref_U8s(main2), letters("/"), text));
    let outside: Pinned<Buf> | null = null;
    for (const spelled of spellings.all()) {
      const onDisk = fromRoot.findEntryPointOnDisk(spelled.bytes());
      if (onDisk === null) continue;
      if (!mayLeadTo(onDisk.bytes())) {
        if (outside === null) outside = onDisk as Pinned<Buf> | null;
        continue;
      }
      const path = fromRoot.findGuessedEntryPoint(spelled.bytes());
      if (path === null) {
        const base = pinned(mention.clone());
        namesLeftOut.push(
          new NameLeftOut(
            LeftOutBecause.KeptOutByPlugin,
            /* leadsTo */ onDisk.moved(),
            base.name.moved(),
            base.writtenIn.moved(),
            base.writtenAt,
          ),
        );
        return null;
      }
      if (!mayLeadTo(path.bytes())) {
        if (outside === null) outside = path as Pinned<Buf> | null;
        continue;
      }
      const root = pinned(spellRootOfExecutable(paths));
      const levels = countFolders(paths.rootDirectory.bytes());
      const writtenDownAs = isSame(spelled.bytes(), text)
        ? pinned(joinBelowRoot(root.bytes(), levels, text))
        : pinned(nameFromWorkingDirectory(text));
      return new NamedFile(path, !namesDirectory(text) ? writtenDownAs : null);
    }
    let outside2: Pinned<Buf> | null;
    if (outside !== null) {
      outside2 = outside;
    } else {
      const above = pinned(
        new Successors<Bytes>(root.bytes(), given => {
          const end = immutableLastIndexOfChar(given, ch("/"));
          if (end === null) return null;
          return end > 0 ? given.subarray(0, end) : null;
        }),
      );
      let found: Pinned<Buf> | null = null;
      let count = 0;
      for (let next = above.iteratorNext(); next !== null; next = above.iteratorNext()) {
        if (!(count++ >= 1)) continue;
        const entryPointOnDisk = fromRoot.findEntryPointOnDisk(concat(next, letters("/"), text).bytes());
        if (entryPointOnDisk !== null) {
          found = entryPointOnDisk;
          break;
        }
      }
      outside2 = found;
    }
    if (outside2 !== null) {
      const base = pinned(mention.clone());
      const nameLeftOut: Pinned<NameLeftOut> | null = new NameLeftOut(
        base.because,
        /* leadsTo */ outside2.moved(),
        base.name.moved(),
        base.writtenIn.moved(),
        base.writtenAt,
      );
      if (nameLeftOut !== null) namesLeftOut.push(nameLeftOut);
    }
    return null;
  }

  findFilesWrittenInPartAsEntryPoints(this: Pinned<EntryPointFinder>, names: Lasting<[Bytes, Bytes | null][]>): Vec<NamedFile> {
    const here = this.input.code.workingDirectory;
    const rootDirectory = this.codeFromRoot.workingDirectory;
    const yes = pinned(new Vec<[Bytes, Bytes | null]>());
    const no = pinned(new Vec<[Bytes, Bytes | null]>());
    for (const name of names) {
      if (isBareName(name[0])) yes.push(name);
      else no.push(name);
    }
    const found = pinned(this.lookFrom(rootDirectory.bytes(), yes.all()));
    const bufs = this.input.options.aot.runsInPlace
      ? pinned(this.lookFrom(here.bytes(), no.all()))
      : pinned(this.lookFrom(rootDirectory.bytes(), no.all()));
    found.add(bufs.all());
    bufs.length = 0;
    const all = found.all();
    const vec = pinned(new Vec<NamedFile>());
    vec.reserve(all.length);
    for (const item of all) vec.push(NamedFile.at(item));
    if (this.buildsOutsideRoot()) {
      const bytess = no.all();
      const relative = pinned(new Vec<[Bytes, Bytes | null]>());
      for (const item of bytess) {
        if (!isRelativePath(item[0])) continue;
        relative.push(item);
      }
      for (const item of this.lookFrom(here.bytes(), relative.all()).all()) {
        const written = computeRelativePath(toNative(here.bytes()), toNative(item.bytes()));
        const writtenDownAs: Pinned<Buf> | null = written !== null ? nameFromWorkingDirectory(written.bytes()) : null;
        vec.push(new NamedFile(item, writtenDownAs));
      }
    }
    return vec.moved();
  }

  findFilesWrittenAsEntryPoints(
    this: Pinned<EntryPointFinder>,
    finders: Pinned<FileFinders>,
    fileName: Bytes,
    names: Lasting<[Pinned<Buf>, Pinned<Buf> | null][]>,
  ): Vec<NamedFile> {
    const found = pinned(new Vec<NamedFile>());
    const knownInPart = pinned(new Vec<[Bytes, Bytes | null]>());
    for (const name of names) {
      if (name[1] === null) {
        const text = name[0];
        const fileWrittenAsEntryPoint = this.findFileWrittenAsEntryPoint(finders, fileName, text.bytes());
        if (fileWrittenAsEntryPoint !== null) found.push(fileWrittenAsEntryPoint);
      } else {
        knownInPart.push(borrowName(name));
      }
    }
    const room = pinned(this.findFilesWrittenInPartAsEntryPoints(knownInPart.all()));
    found.add(room.all());
    room.length = 0;
    return found.moved();
  }

  joinAsExecutableDoes(this: Pinned<EntryPointFinder>, directory: Bytes, text: Bytes): Pinned<Buf> | null {
    const { aot, paths } = this.input.options;
    if (aot.runsInPlace) return null;
    const belowRoot = computeRelativePath(paths.rootDirectory.bytes(), toNative(directory));
    if (belowRoot === null) return null;
    this.input.host.noteWayNamed(concat(belowRoot.bytes(), letters("/"), text).bytes());
    const root = pinned(spellRootOfExecutable(paths));
    const levels = countFolders(paths.rootDirectory.bytes());
    const folder = pinned(joinBelowRoot(root.bytes(), levels, belowRoot.bytes()));
    const floor = bitOf(!startsWithText(root.bytes(), "/"));
    const isNamed = (folder: Bytes): boolean => folder.length !== 0;
    const iterator = split(folder.bytes(), letters("/"));
    const kept = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!isNamed(next)) continue;
      kept.push(next);
    }
    const iterator2 = split(text, letters("/"));
    for (let segment = iterator2.iteratorNext(); segment !== null; segment = iterator2.iteratorNext()) {
      if (!(segment.length === 0 || (segment.length === 1 && segment[0] === ch(".")))) {
        if (isText(segment, "..") && kept.length > floor) {
          if (kept.length > 0) kept.pop();
        } else if (!isText(segment, "..")) {
          kept.push(segment);
        }
      }
    }
    const iterator3 = split(root.bytes(), letters("/"));
    const ofRoot = pinned(new Vec<Bytes>());
    for (let next = iterator3.iteratorNext(); next !== null; next = iterator3.iteratorNext()) {
      if (!isNamed(next)) continue;
      ofRoot.push(next);
    }
    if (ofRoot.length === 0) return null;
    const to = ofRoot.length - 1;
    const nameOfRoot = ofRoot.room[ofRoot.length - 1];
    const aboveRoot = subarray(ofRoot.room, 0, to);
    const at = aboveRoot.length;
    const mount = at < kept.length ? kept.room[at] : null;
    if (
      kept.length >= aboveRoot.length &&
      isSameList(subarray(kept.room, 0, aboveRoot.length), aboveRoot, (x, y) => isSame(x, y)) &&
      !(
        (mount === null || nameOfRoot === null ? mount === null && nameOfRoot === null : isSame(mount, nameOfRoot)) ||
        (mount === null || FOLDER_ABOVE_ROOT === null ? mount === null && FOLDER_ABOVE_ROOT === null : isSame(mount, FOLDER_ABOVE_ROOT))
      )
    ) {
      const place = aboveRoot.length;
      const vec = pinned(new Vec<Bytes>());
      vec.reserve(levels);
      for (let i = 0; i < levels; i++) vec.push(FOLDER_ABOVE_ROOT);
      kept.splice(place, place, vec);
    }
    const start = floor === 0 ? letters("/") : NOTHING;
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const item of kept.all()) {
      if (!isFirst) buf.push(ch("/"));
      isFirst = false;
      buf.add(item);
    }
    return concat(start, buf.bytes());
  }

  answer(this: Pinned<EntryPointFinder>, finders: Pinned<FileFinders>, question: Question): Vec<NamedFile> {
    const fromHere = (): FileFinder => finders.fromWorkingDirectory();
    const x = question.readAs;
    let found: Pinned<Buf> | null;
    matched: {
      let names: Lasting<[Pinned<Buf>, Pinned<Buf> | null][]>;
      let names2: Lasting<[Pinned<Buf>, Pinned<Buf> | null][]>;
      arm2: {
        switch (x) {
          case ReadAs.EntryPoint: {
            const names = question.names.all();
            return this.findFilesWrittenAsEntryPoints(finders, question.fileName.bytes(), names);
          }
          case ReadAs.Import: {
            if (question.names.length === 1 && question.names.room[0][1] === null) {
              const text = question.names.room[0][0];
              found = fromHere().findImport(question.fileName.bytes(), text.bytes());
              break matched;
            }
            const names = question.names.all();
            names2 = names;
            break arm2;
          }
          case ReadAs.Require: {
            if (question.names.length === 1 && question.names.room[0][1] === null) {
              const text = question.names.room[0][0];
              found = fromHere().findRequired(question.fileName.bytes(), text.bytes());
              break matched;
            }
            const names = question.names.all();
            names2 = names;
            break arm2;
          }
          case ReadAs.Url: {
            if (question.names.length === 1 && question.names.room[0][1] === null) {
              const text = question.names.room[0][0];
              const directory = this.input.host.directoryOf(question.fileName.bytes());
              const writtenDownAs = this.joinAsExecutableDoes(cowDeref_U8s(directory), text.bytes());
              const path = fromHere().findImport(question.fileName.bytes(), text.bytes());
              const namedFile = path !== null ? new NamedFile(path, writtenDownAs) : null;
              const all: Lasting<NamedFile[]> = namedFile !== null ? [namedFile] : [];
              return vecOf<NamedFile>(all);
            }
            const questionNames = question.names.all();
            names = questionNames;
            break;
          }
          default: {
            const questionNames = question.names.all();
            names = questionNames;
            break;
          }
        }
        const directory = this.input.host.directoryOf(question.fileName.bytes());
        const all = pinned(new Vec<NamedFile>());
        for (const name of names) {
          const name2 = borrowName(name);
          for (const item of this.lookFrom(cowDeref_U8s(directory), [name2]).all()) {
            const text: Pinned<Buf> | null =
              name2[1] === null ? Buf.of(name2[0]) : computeRelativePath(cowDeref_U8s(directory), item.bytes());
            const text2: Bytes | null = text !== null ? text.bytes() : null;
            const writtenDownAs: Pinned<Buf> | null = text2 !== null ? this.joinAsExecutableDoes(cowDeref_U8s(directory), text2) : null;
            all.push(new NamedFile(item, writtenDownAs));
          }
        }
        return all.moved();
      }
      const names3 = pinned(new Vec<[Bytes, Bytes | null]>());
      names3.reserve(names2.length);
      for (const item of names2) names3.push(borrowName(item));
      const directory = this.input.host.directoryOf(question.fileName.bytes());
      const lookFrom = this.lookFrom(cowDeref_U8s(directory), names3.all()).all();
      const vec = pinned(new Vec<NamedFile>());
      vec.reserve(lookFrom.length);
      for (const item of lookFrom) vec.push(NamedFile.at(item));
      return vec.moved();
    }
    const all: Lasting<Pinned<Buf>[]> = found !== null ? [found] : [];
    const vec = pinned(new Vec<NamedFile>());
    vec.reserve(all.length);
    for (const item of all) vec.push(NamedFile.at(item));
    return vec.moved();
  }

  canBeEntryPoint(this: Pinned<EntryPointFinder>, path: Bytes, because: FoundBecause, startsWorkerByWholeName: boolean): boolean {
    const loader = loaderNamedByPath_VecU8(this.input.options.load.loaders.all(), path);
    let fits: boolean;
    if (loader !== null) {
      fits = scriptKindOf(loader) !== null || (givesData(loader) && !foundBecauseIsForWorker(because));
    } else {
      const lastIndex = immutableLastIndexOfChar(path, ch("/"));
      const name = path.subarray(lastIndex !== null ? lastIndex + 1 : 0);
      fits = startsWorkerByWholeName && !containsChar(name, ch(".")) && this.input.host.isCode(path);
    }
    const isFileOnDisk = startsWithText(path, "/") && !isHostPath(path);
    return fits && isFileOnDisk && !isDeclarationFileName(path);
  }

  writeDownNames(
    this: Pinned<EntryPointFinder>,
    files: Pinned<Vec<NamedFile>>,
    because: FoundBecause,
    startsWorkerByWholeName: boolean,
    namesWritten: Pinned<Vec<Pinned<EntryPointPaths>>>,
  ): Vec<Pinned<Buf>> {
    const paths = pinned(roomy<Pinned<Buf>>(files.length));
    for (const file of files.all()) {
      const { path, writtenDownAs } = file;
      if (writtenDownAs !== null && this.canBeEntryPoint(path.bytes(), because, startsWorkerByWholeName))
        namesWritten.push(new EntryPointPaths(writtenDownAs.moved(), sourcePathOf(path.bytes())));
      paths.push(path);
    }
    return paths.moved();
  }

  mayGetContentsFromPlugin(this: Pinned<EntryPointFinder>, path: Bytes): boolean {
    const host = this.input.host;
    return host.isPluginSource(path) || contains(host.getBackgroundReads().all(), path);
  }

  findName(
    this: Pinned<EntryPointFinder>,
    path: Bytes,
    pathOfCopy: Bytes | null,
    because: FoundBecause,
    startsWorkerByWholeName: boolean,
  ): Pinned<Buf> | null {
    const { aot, paths } = this.input.options;
    if (!this.canBeEntryPoint(path, because, startsWorkerByWholeName)) return null;
    if (pathOfCopy !== null) {
      const belowRoot = stripPrefixBytes(pathOfCopy, paths.modulePrefix.bytes());
      return Buf.of(belowRoot ?? pathOfCopy);
    }
    if (pathOfCopy === null && aot.runsInPlace) return Buf.of(toNative(path));
    return computeRelativePath(paths.rootDirectory.bytes(), toNative(path));
  }

  find(this: Pinned<EntryPointFinder>, code: CodeView): Pinned<EntryPointsFound> {
    using found = this.found.lock();
    const unsynchronizedValue = found.unsynchronizedValue;
    const { aot, paths } = this.input.options;
    const mentions = pinned(this.collectMentions(code, unsynchronizedValue));
    if (code.isOnlyAskedWhetherMoreIsNamed()) {
      const all = unsynchronizedValue.entryPoints.all();
      const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
      for (const item of all) set.insert(item[0].bytes());
      const entryPoints = code.entryPoints();
      const set2 = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
      for (const entryPoint of entryPoints) {
        const value = pinned(this.keyOf(code.fileName(entryPoint)));
        set2.insert(value);
      }
      const isKnown = (key: Pinned<Buf>): boolean => {
        if (set.has(key.bytes())) return true;
        return set2.has(key);
      };
      const settled = this.input.host.getLevelsAboveRoot();
      const liesAboveFolders = settled !== null && countLevelsAboveRoot(code, paths) > settled;
      const filesThatGuessesAloneBring = code.filesThatGuessesAloneBring();
      let holds: boolean = true;
      for (const item of filesThatGuessesAloneBring) {
        const f = (given: FileId): [FileId, ParsedSource] | null => {
          const parsedSource = parsedSourceIn(code, given);
          if (parsedSource === null) return null;
          return [given, parsedSource];
        };
        const fileId = f(item);
        if (fileId === null) continue;
        if (!namesOnlyWhatReachesNoFile(code, fileId[0], fileId[1].builtins)) {
          holds = false;
          break;
        }
      }
      const reachesBeyondWhatIsRead = !holds;
      let isMoreNamed: boolean = liesAboveFolders || reachesBeyondWhatIsRead;
      if (!isMoreNamed) {
        const mentions2 = mentions.all();
        let holds: boolean = false;
        for (const item of mentions2) {
          const named = item.named;
          let holds2: boolean;
          matched: {
            let name: Pinned<Buf>;
            switch (named.kind) {
              case NamedKind.ByName:
                holds2 = true;
                break matched;
              case NamedKind.File: {
                const key = pinned(this.keyOf(named.path.bytes()));
                holds2 = unsynchronizedValue.merelyGuessed.has(key) || !isKnown(key);
                break matched;
              }
              case NamedKind.Url:
                name = named.url;
                break;
              case NamedKind.Text:
                name = named.text.name;
                break;
            }
            const name2 = name;
            holds2 = !unsynchronizedValue.textsInProgram.has(name2);
          }
          if (holds2) {
            holds = true;
            break;
          }
        }
        isMoreNamed = holds;
      }
      return new EntryPointsFound(
        /* paths */ new Vec<Pinned<Buf>>(),
        /* dropped */ new Vec<Pinned<Buf>>(),
        /* namedBy */ new Vec<[Pinned<Buf>, NamingLoad | null]>(),
        isMoreNamed,
      );
    }
    if (!aot.runsInPlace) {
      const deepest = countFolders(paths.rootDirectory.bytes()) + 2;
      const held = pinned(this.mentionCodeThatHoldsPathsAboveRoot(code, unsynchronizedValue, deepest));
      mentions.add(held.all());
      held.length = 0;
    }
    const followed = this.follow(code, unsynchronizedValue, mentions);
    if (followed.paths.length === 0) {
      const [dropped, mentions]: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Mention>>>] = this.settleLevelsAboveRoot(
        code,
        unsynchronizedValue,
      );
      const codeOfWorkers = this.follow(code, unsynchronizedValue, mentions);
      followed.dropped.become(dropped);
      followed.paths.become(codeOfWorkers.paths);
      followed.namedBy.add(codeOfWorkers.namedBy.all());
      codeOfWorkers.namedBy.length = 0;
    }
    return followed;
  }

  follow(
    this: Pinned<EntryPointFinder>,
    code: CodeView,
    found: Pinned<FoundSoFar>,
    mentions: Pinned<Vec<Pinned<Mention>>>,
  ): Pinned<EntryPointsFound> {
    if (mentions.length === 0) return EntryPointsFound.default();
    const tables = FileFinderTables.default();
    const tables2 = FileFinderTables.default();
    const tables3: [FileFinderTables, FileFinderTables] = [tables, tables2];
    try {
      const finders = pinned(
        new FileFinders(tables3, new LoadHostAsCodeHost(this.input.host), [this.input.code, this.codeFromRoot], /* finders */ [null, null]),
      );
      const all = code.entryPoints();
      const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
      for (const item of all) {
        const value = pinned(this.keyOf(code.fileName(item)));
        set.insert(value);
      }
      for (const entryPoint of found.entryPoints.all()) {
        const value = pinned(entryPoint[0].clone());
        set.insert(value);
      }
      const further = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>, Pinned<FoundEntryPoint>]>());
      const loads = pinned(new Vec<[Pinned<Buf>, NamingLoad | null]>());
      for (const mention of mentions.all()) {
        const { named, because, startedAt, namedBy } = mention;
        const keysOfAnswer = pinned(new Vec<Pinned<Buf>>());
        let startsWorkerByWholeName: boolean = false;
        let paths: Pinned<Vec<Pinned<Buf>>>;
        let pathOfCopy: Pinned<Buf> | null;
        let question: Question | null;
        switch (named.kind) {
          case NamedKind.ByName: {
            const namedQuestion = named.value;
            if (found.asked.has(namedQuestion)) continue;
            const question2 = named.value;
            const staysInRoot =
              question2.isWrittenElsewhere && question2.readAs === ReadAs.EntryPoint && !this.input.options.aot.runsInPlace;
            let files: Pinned<Vec<NamedFile>>;
            if (staysInRoot) {
              const leftOut = found.namesLeftOut;
              const writtenAt = startedAt !== null ? startedAt[1] : 0;
              const bufs = question2.names.all();
              const vec = pinned(new Vec<NamedFile>());
              for (const buf of bufs) {
                if (buf[1] !== null) continue;
                const text = buf[0];
                const mention = pinned(
                  new NameLeftOut(
                    LeftOutBecause.LiesOutsideRoot,
                    /* leadsTo */ new Buf(),
                    /* name */ text.clone(),
                    /* writtenIn */ question2.fileName.clone(),
                    writtenAt,
                  ),
                );
                const fileInRoot = this.findFileInRoot(code, finders, mention, leftOut);
                if (fileInRoot === null) continue;
                vec.push(fileInRoot);
              }
              files = vec;
            } else {
              files = this.answer(finders, question2);
            }
            const isWhole = question2.names.all().every(x => x[1] === null);
            startsWorkerByWholeName = because === FoundBecause.StartsWorker && isWhole && !question2.isGuess;
            const written = found.namesWritten;
            const paths2 = pinned(this.writeDownNames(files, because, startsWorkerByWholeName, written));
            paths = paths2;
            pathOfCopy = null;
            question = question2;
            break;
          }
          case NamedKind.File: {
            if (named.pathOfCopy !== null && this.mayGetContentsFromPlugin(named.path.bytes())) continue;
            const path = named.path;
            const namedPathOfCopy = named.pathOfCopy;
            paths = vecOf([path]);
            pathOfCopy = namedPathOfCopy;
            question = null;
            break;
          }
          case NamedKind.Url: {
            const url = named.url;
            if (found.textsInProgram.has(url)) continue;
            const { url: url2, levels } = named;
            const isFirst = found.urlsRead.insert([url2.clone(), levels]);
            if (isFirst) {
              const path = this.input.host.beginAtText(url2.bytes(), levels);
              if (path !== null) {
                found.textsInProgram.insert(url2.clone());
                const begun: [usize, Pinned<Buf>, Pinned<Buf>] | null = levels !== null ? [levels, url2.clone(), path.clone()] : null;
                if (begun !== null) found.codeOfLevels.push(begun);
                const entryPoint = pinned(
                  new FoundEntryPoint(
                    /* sourcePath */ url2.clone(),
                    /* name */ url2.moved(),
                    because,
                    startedAt,
                    /* starts */ new Vec<[u32, u32]>(),
                    /* isGuess */ false,
                  ),
                );
                loads.push([path.clone(), namedBy]);
                found.namedOtherwise.insert(this.keyOf(path.bytes()));
                further.push([this.keyOf(path.bytes()), path, entryPoint]);
              }
            }
            continue;
          }
          case NamedKind.Text: {
            const url = named.text.name;
            if (found.textsInProgram.has(url)) continue;
            const { text, levels } = named;
            const isFirst = found.urlsRead.insert([text.name.clone(), levels]);
            if (isFirst) {
              const path = this.input.host.beginAtTextOfBlob(text, levels);
              if (path !== null) {
                found.textsInProgram.insert(text.name.clone());
                const begun: [usize, Pinned<Buf>, Pinned<Buf>] | null = levels !== null ? [levels, text.name.clone(), path.clone()] : null;
                if (begun !== null) found.codeOfLevels.push(begun);
                const entryPoint = pinned(
                  new FoundEntryPoint(
                    /* sourcePath */ text.name.clone(),
                    text.name.moved(),
                    because,
                    startedAt,
                    /* starts */ new Vec<[u32, u32]>(),
                    /* isGuess */ false,
                  ),
                );
                loads.push([path.clone(), namedBy]);
                found.namedOtherwise.insert(this.keyOf(path.bytes()));
                further.push([this.keyOf(path.bytes()), path, entryPoint]);
              }
            }
            continue;
          }
        }
        for (const path of paths.all()) {
          keysOfAnswer.push(this.keyOf(path.bytes()));
          if (!foundBecauseIsForWorker(because)) found.namedByMoreThanWorkers.insert(this.keyOf(path.bytes()));
          if (because === FoundBecause.MayStartWorker) found.namedAsWhatAWorkerMayStart.insert(this.keyOf(path.bytes()));
          if (because !== FoundBecause.MayStartWorker) found.namedForMoreThanAWorkerThatMayStart.insert(this.keyOf(path.bytes()));
          const value = pinned(this.keyOf(path.bytes()));
          if (set.has(value)) {
            if (because === FoundBecause.StartsWorker) countAsSure(found.entryPoints.all(), this.keyOf(path.bytes()).bytes());
            loads.push([path, namedBy]);
            continue;
          }
          const copy_ = pathOfCopy !== null ? pathOfCopy.bytes() : null;
          const name = this.findName(path.bytes(), copy_, because, startsWorkerByWholeName);
          if (name === null) continue;
          const entryPoint: Pinned<FoundEntryPoint> = new FoundEntryPoint(
            sourcePathOf(path.bytes()),
            name.moved(),
            because,
            startedAt !== null ? [startedAt[0].clone(), startedAt[1]] : null,
            /* starts */ new Vec<[u32, u32]>(),
            /* isGuess */ false,
          );
          const fromHere = finders.fromWorkingDirectory();
          const begunAt =
            because === FoundBecause.MayStartWorker
              ? fromHere.findGuessedEntryPoint(entryPoint.sourcePath.bytes())
              : fromHere.findEntryPoint(entryPoint.sourcePath.bytes());
          if (begunAt === null) continue;
          const key = pinned(this.keyOf(begunAt.bytes()));
          keysOfAnswer.push(key.clone());
          loads.push([begunAt.clone(), namedBy]);
          if (!set.has(key)) further.push([key, begunAt, entryPoint]);
        }
        if (!foundBecauseIsForWorker(because) || startedAt === null) {
          for (const item of keysOfAnswer.all()) {
            const value = pinned(item.clone());
            found.namedOtherwise.insert(value);
          }
        }
        if (question !== null) {
          if (namedBy !== null) {
            const name = question.nameOfPackage();
            if (name !== null) {
              const askedIn = pinned(this.keyOf(question.fileName.bytes()));
              const bufs = keysOfAnswer.all();
              if (bufs.some(x => !liesWhereNameIsLookedFor(askedIn.bytes(), name, x.bytes())))
                found.namesAsked.push(
                  new NameAsked(
                    /* fileName */ askedIn,
                    Buf.of(name),
                    question.readAs === ReadAs.Require,
                    vecOf(keysOfAnswer.all().map(x => pinned(x.clone()))),
                  ),
                );
            }
          }
          found.asked.insert_4<Pinned<Vec<Pinned<Buf>>>>(question, keysOfAnswer);
        }
      }
      const guessedBefore = found.merelyGuessed.all.length;
      for (const item of further.all()) {
        const value = pinned(item[0].clone());
        found.merelyGuessed.insert(value);
      }
      const bufs = loads.all();
      for (const [path, load] of bufs) if (!(load !== null && load.mayBeLeftOut)) found.merelyGuessed.remove_10(this.keyOf(path.bytes()));
      if (further.length === 0 && found.merelyGuessed.all.length === guessedBefore) {
        this.noteFilesThatWorkerMayStart(found);
        return new EntryPointsFound(
          /* paths */ new Vec<Pinned<Buf>>(),
          /* dropped */ new Vec<Pinned<Buf>>(),
          /* namedBy */ loads.moved(),
          /* isMoreNamed */ false,
        );
      }
      sharedSortUnstable_VecU8AndVecU8AndFoundEntryPoint(further.all());
      further.dedupAt((i, k) => isSame(further.room[i][0].bytes(), further.room[k][0].bytes()));
      const paths = pinned(roomy<Pinned<Buf>>(further.length));
      let left = further.all();
      let holds: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        if (left2[0][2].because === FoundBecause.MayStartWorker) {
          holds = true;
          break;
        }
      }
      if (holds) this.input.host.holdFailedLoads();
      const furtherBufs = further.all();
      for (const [key, path, entryPoint] of furtherBufs) {
        paths.push(path);
        found.entryPoints.push([key, entryPoint]);
      }
      const foundBufs = found.entryPoints.all();
      const sourcePaths = pinned(new Vec<Pinned<Buf>>());
      for (const foundBuf of foundBufs) {
        if (found.merelyGuessed.find(foundBuf[0]) !== null) continue;
        const sourcePath = foundBuf[1].sourcePath;
        if (!!isNameOfText(sourcePath.bytes())) continue;
        sourcePaths.push(sourcePath.clone());
      }
      this.input.host.beginAt(sourcePaths.all());
      this.noteFilesThatWorkerMayStart(found);
      return new EntryPointsFound(
        paths.moved(),
        /* dropped */ new Vec<Pinned<Buf>>(),
        /* namedBy */ loads.moved(),
        /* isMoreNamed */ false,
      );
    } finally {
      dropFileFinderTables(tables3[0]);
      dropFileFinderTables(tables3[1]);
    }
  }

  takeExcludedNames(this: Pinned<EntryPointFinder>): Vec<Pinned<NameLeftOut>> {
    const made = this.found.lock();
    let names: Pinned<Vec<Pinned<NameLeftOut>>>;
    try {
      names = pinned(made.unsynchronizedValue.namesLeftOut.taken());
    } finally {
      made.drop();
    }
    sharedSortUnstable(names.all(), nameLeftOutCmp);
    names.dedupAt((i, k) => {
      const repeated = names.room[i];
      const kept = names.room[k];
      return repeated.because === kept.because && isSame(repeated.leadsTo.bytes(), kept.leadsTo.bytes());
    });
    return names.moved();
  }

  takeNamesWritten(this: Pinned<EntryPointFinder>): Vec<Pinned<EntryPointPaths>> {
    using made = this.found.lock();
    return made.unsynchronizedValue.namesWritten.taken().moved();
  }

  finish(
    this: Pinned<EntryPointFinder>,
    files: Files,
    writtenCount: usize,
  ): [Pinned<Vec<Pinned<FoundEntryPoint>>>, Pinned<Vec<[FileId, ExprId]>>, Pinned<Vec<NameOfLoad>>] {
    const result = this.found.getMut();
    const found = pinned(result.moved());
    result.become(FoundSoFar.default());
    const all = found.entryPoints.all();
    const map = pinned(HashMap.default2<Bytes, Pinned<FoundEntryPoint>, typeof OfBytes4>(OfBytes4));
    for (const [key, entryPoint] of all) {
      const k = key.bytes();
      map.insert(k, entryPoint);
    }
    const taken = writtenCount <= files.codeGraph.entryPoints.length ? subarray(files.codeGraph.entryPoints, writtenCount) : null;
    const all2: Lasting<u32[]> = taken !== null ? taken : [];
    const keys = mappedList<u32, Pinned<Buf>>(all2, item => this.keyOf(files.module(item).path.pretty));
    const bufs = keys.all();
    const entryPoints = pinned(new Vec<Pinned<FoundEntryPoint>>());
    entryPoints.reserve(bufs.length);
    for (const buf of bufs) {
      const entryPoint = map.get(buf.bytes());
      entryPoints.push(entryPoint!.clone());
    }
    this.listStarts(files, found, keys.all(), entryPoints.all());
    const keysBufs = keys.all();
    const foundEntryPoints = entryPoints.all();
    const count = Math.min(keysBufs.length, foundEntryPoints.length);
    for (let i = 0; i < count; i++) {
      const key = keysBufs[i];
      const entryPoint = foundEntryPoints[i];
      let isGuess = entryPoint.because === FoundBecause.MayStartWorker;
      if (isGuess) {
        isGuess = !found.namedForMoreThanAWorkerThatMayStart.has(key);
      }
      entryPoint.isGuess = isGuess;
    }
    const followedWorkers = pinned(this.listFollowedWorkers(files, found));
    if (logsStages()) {
      const foundEntryPoints = entryPoints.all();
      let filesOfWorkers = 0;
      for (const foundEntryPoint of foundEntryPoints) {
        if (!foundBecauseIsForWorker(foundEntryPoint.because)) continue;
        filesOfWorkers++;
      }
      sayLoadGoesOn(filesOfWorkers);
    }
    const namesOfLoads = pinned(this.listNamesOfLoads(files, found.namesAsked.moved()));
    return [entryPoints, followedWorkers, namesOfLoads];
  }

  listNamesOfLoads(this: Pinned<EntryPointFinder>, files: Files, asked: Pinned<Vec<NameAsked>>): Vec<NameOfLoad> {
    if (asked.length === 0) return new Vec<NameOfLoad>();
    const all = files.codeGraph.compiledFiles;
    const map = pinned(HashMap.default2<Pinned<Buf>, FileId, typeof OfBuf>(OfBuf));
    for (const item of all) {
      const k = pinned(this.keyOf(files.module(item).path.pretty));
      map.insert(k, item);
    }
    const nameAskeds = asked.all();
    const vec = pinned(new Vec<NameOfLoad>());
    for (const nameAsked of nameAskeds) {
      const f = (asked: NameAsked): NameOfLoad | null => {
        const bufs = asked.keysOfAnswer.all();
        const mapIsSame = map.find(asked.fileName);
        if (mapIsSame === null) return null;
        const askedIn = map.rows.values.room[mapIsSame];
        let leadsTo: u32 | null = null;
        for (const buf of bufs) {
          const mapIsSame = map.lookUp(buf);
          if (mapIsSame !== undefined) {
            leadsTo = mapIsSame;
            break;
          }
        }
        if (leadsTo === null) return null;
        return new NameOfLoad(askedIn, asked.name, asked.isRequire, leadsTo);
      };
      const nameOfLoad = f(nameAsked);
      if (nameOfLoad === null) continue;
      vec.push(nameOfLoad);
    }
    return vec.moved();
  }

  /** Returns the constructions whose known names led to entry points, and those that start from known code. A construction that may also get an unknown name isn't one of them. */
  listFollowedWorkers(this: Pinned<EntryPointFinder>, files: Files, found: Pinned<FoundSoFar>): Vec<[FileId, ExprId]> {
    const all = files.codeGraph.entryPoints;
    const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const item of all) {
      const value = pinned(this.keyOf(files.module(item).path.pretty));
      set.insert(value);
    }
    return collectNamedWorkers(files, named => {
      switch (named.kind) {
        case NamedKind.ByName: {
          const question = named.value;
          const keys = found.asked.lookUp(question);
          if (keys === undefined) return false;
          const keysFound = keys.all().some(item => set.has(item));
          return keysFound;
        }
        case NamedKind.File: {
          const value = pinned(this.keyOf(named.path.bytes()));
          return set.has(value);
        }
        case NamedKind.Url:
        case NamedKind.Text:
          return false;
      }
      unreachable();
    });
  }

  listStarts(
    this: Pinned<EntryPointFinder>,
    files: Files,
    found: Pinned<FoundSoFar>,
    keys: Lasting<Pinned<Buf>[]>,
    entryPoints: Lasting<Pinned<FoundEntryPoint>[]>,
  ): void {
    const count = keys.length;
    const map = pinned(HashMap.default2<Bytes, usize, typeof OfBytes4>(OfBytes4));
    for (let i = 0; i < count; i++) {
      const k = keys[i].bytes();
      map.insert(k, i);
    }
    const filesFound = files.codeGraph.compiledFiles.some(item => {
      const parsedSource = parsedSourceIn(new FilesAsCodeView(files), item);
      return parsedSource !== null && (parsedSource.contents.startsWorkerOutOfSight || parsedSource.contents.handsWorkerConstructorOn);
    });
    for (const file of files.codeGraph.compiledFiles) {
      const source = parsedSourceIn(new FilesAsCodeView(files), file);
      if (source === null) {
        for (const entryPoint of entryPoints) entryPoint.starts.length = 0;
        return;
      }
      const workerStarts = source.contents.workerStarts.all();
      const isAsked = (start: Pinned<WorkerStart>): boolean => {
        switch (start.place) {
          case PlaceOfName.Constructor:
            return true;
          case PlaceOfName.Preload:
            return false;
          default:
            return filesFound;
        }
      };
      for (const start of workerStarts) {
        if (!isAsked(start)) continue;
        const ofStart = Mention.ofStart(new FilesAsCodeView(files), file, start);
        const named = ofStart !== null ? ofStart.named : null;
        let ownKey: [Pinned<Buf>];
        let bufs: Lasting<Pinned<Buf>[]>;
        if (named !== null && named.kind === NamedKind.ByName) {
          const question = named.value;
          const answer = found.asked.lookUp(question);
          if (answer !== undefined) {
            bufs = answer.all();
          } else {
            for (const entryPoint of entryPoints) entryPoint.starts.length = 0;
            return;
          }
        } else if (named !== null && named.kind === NamedKind.File) {
          ownKey = [this.keyOf(named.path.bytes())];
          bufs = [ownKey[0]];
        } else {
          bufs = [];
        }
        for (const place of bufs) {
          const mapPlace = map.lookUp(place.bytes());
          if (mapPlace === undefined) continue;
          const starts = entryPoints[mapPlace].starts;
          let holds: boolean = false;
          if (starts.length > 0) {
            const startsStart = starts.room[starts.length - 1];
            holds = startsStart[0] === file && startsStart[1] === start.at;
          }
          if (!holds) starts.push([file, start.at]);
        }
      }
    }
    const count2 = Math.min(keys.length, entryPoints.length);
    for (let i = 0; i < count2; i++) {
      const key = keys[i];
      const entryPoint = entryPoints[i];
      // A package's file that is held as a file and that sure starts name too waits for those starts. The reach seeds it
      // behind them, as what a Worker may start.
      let holds = foundBecauseIsForWorker(entryPoint.because);
      if (holds) {
        holds = found.namedAsWhatAWorkerMayStart.has(key);
      }
      let waitsThoughHeld: boolean = holds && isInNodeModules(entryPoint.sourcePath.bytes());
      if (waitsThoughHeld) {
        waitsThoughHeld = !found.namedByMoreThanWorkers.has(key);
      }
      // Of two mentions of one file either reason may have stayed.
      if (waitsThoughHeld) entryPoint.because = FoundBecause.MayStartWorker as FoundBecause;
      const isNamedOtherwise = found.namedOtherwise.has(key) && !waitsThoughHeld;
      if (!foundBecauseIsForWorker(entryPoint.because) || isNamedOtherwise) entryPoint.starts.length = 0;
    }
  }
}

class OfEntryPointsQuestion {
  static hashOne(self: Question): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: Question, other: Question): boolean {
    "use inline";
    return self.eq(other);
  }
}
