"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, stripPrefixBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { caught, holdsFor, orderOf } from "../../../rust/core.ts";
import { ThrownUsize, anyFrom } from "../../../rust/lists.ts";
import { Vec, filled, madeTimes, mappedList, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, letters, subarray } from "dough";
import type { Options } from "../options.ts";
import { mapEach, mapEach2, runSerially } from "../ir/parallel.ts";
import { resolveLoadsThroughImportedLoaders } from "../load/contents/load-names.ts";
import { isInNodeModules, readFileBytes } from "../load/index.ts";
import { parsedSource } from "../load/sources.ts";
import { CodeOutsideRun, sayCodeOutsideRun, sayWhoseFiles } from "../test-run-report/index.ts";
import { type RunInput, WhoseFile } from "./index.ts";
import { inputsOfFileThatNobodyDescribes, withoutExtension } from "./texts.ts";
import { isTestModule } from "../../ast/import-record.ts";
import { type SplitAnyIterator, containsChar, lastIndexOf, split, splitAny } from "../../bun-core/string/immutable.ts";
import { FileKind as UtilFileKind } from "../../bun-core/util.ts";
import { reverseUsizeAndU32CmpOrd2, u32Cmp } from "../../common/answers.ts";
import { OfBuf, OfBytes4 } from "../../common/manuals.ts";
import { JEST_GLOBALS } from "../../js-parser/parser.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  Interner,
  InternerPerThread,
  type SemaAtom,
  atomIsSome,
  createMockFromModule,
  createRequire,
  doMock,
  getBuiltinModule,
  importActual,
  importMock,
  mock,
  module,
  require,
  requireActual,
  requireMock,
  resolve,
} from "../../sema/atom.ts";
import { BindOptions, type BoundInInArena } from "../../sema/bind/index.ts";
import { BindingTag, RuntimeBindOptions } from "../../sema/bind/runtime.ts";
import { fromArgument, fromNative, toNative } from "../../sema/driver/host.ts";
import { type FileAnalysis, analyzeFile, bindFile } from "../../sema/file-analysis.ts";
import { FoldInputs } from "../../sema/fold/define-trie.ts";
import { FoldOptions } from "../../sema/fold/inputs.ts";
import {
  type Expr,
  type ExprId,
  ExprKindTag,
  FileKind as SemaHirFileKind,
  type PropId,
  type PropKey,
  PropKeyKind,
  Span,
  type StmtKind,
  StmtKindTag,
  exprIdFrom,
  propIdFrom,
  propKeyName,
  stmtIdFrom,
} from "../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../sema/hir/expr-flags.ts";
import { type ImportSiteKind, ImportSiteKindTag, ImportSpecifierKind } from "../../sema/import-sites.ts";
import { findSitesByName, findStatementSites } from "../../sema/import-sites/statements.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { CompileParseOptions, parseForCompile, parseForCompileIn } from "../../sema/parser/summarize/compile.ts";
import { type FileId, type Files, OfFileId, fileIdCmp } from "../../sema/program.ts";
import { filesIsCompiled } from "../../sema/program/code-graph.ts";
import { ancestors, basename, inside, parentDirectory } from "../../sema/resolve.ts";
import { Session } from "../../sema/session.ts";
import { sharedSortUnstable10, sharedSortUnstable8, sharedSortUnstableByKey } from "../../sema/util.ts";
import { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { iterate } from "../../sys/index.ts";

export function findFilesLoadedFrom(files: Files, first: Pinned<Vec<FileId>>, stops: (a: FileId) => boolean): Vec<boolean> {
  const isReached = pinned(vecOf(filled(files.modules.length, false)));
  first.retain(file => {
    const old = isReached.room[file];
    isReached.room[file] = true;
    return !old;
  });
  while (first.length > 0) {
    const file = first.pop();
    for (const loaded of files.module(file).codeEdges) {
      if (!stops(loaded)) {
        const old = isReached.room[loaded];
        isReached.room[loaded] = true;
        if (!old) first.push(loaded);
      }
    }
  }
  return isReached.moved();
}

class ListedByRunner implements Value {
  constructor(
    readonly testFiles: Pinned<Vec<FileId>>,
    readonly preloads: Pinned<Vec<FileId>>,
  ) {}
}

export function findFilesListedByRunner(input: RunInput): ListedByRunner {
  const { files, options } = input;
  const startedIn = options.code.workingDirectory;
  const all = options.load.pathsOfPreloads.all();
  const set = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  for (const value of all) {
    const buffer = pinned(fromArgument(startedIn.bytes(), value.bytes()));
    const filesValue = files.byPath.get(buffer.bytes());
    if (filesValue === null) continue;
    set.insert(filesValue);
  }
  const entryPoints = files.codeGraph.entryPoints;
  const count = Math.min(entryPoints.length, options.entryPoints.length);
  const yes = pinned(new Vec<u32>());
  const no = pinned(new Vec<u32>());
  for (let i = 0; i < count; i++) {
    const fileId = entryPoints[i];
    if (set.has(fileId)) yes.push(fileId);
    else no.push(fileId);
  }
  return new ListedByRunner(no, yes);
}

function readFile(inMemoryFiles: Lasting<[Pinned<Buf>, Pinned<Buf>][]>, path: Bytes): Pinned<Buf> | null {
  const native = toNative(path);
  const at = searchBy(inMemoryFiles, held => orderOfBytes(held[0].bytes(), native));
  if (!(at instanceof ThrownUsize)) return inMemoryFiles[at][1].clone();
  return readFileBytes(path);
}

class Manifests implements Value {
  constructor(
    readonly waysIntoProject: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly packagesOfProduct: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
  ) {}

  static default(): Pinned<Manifests> {
    "use inline";
    return new Manifests(HashSet.default2(OfBuf), HashSet.default2(OfBuf));
  }

  read(this: Pinned<Manifests>, folder: Bytes, text: Bytes): void {
    const session = pinned(Session.new());
    try {
      const atoms = Interner.newIn(session);
      const parseOptions = pinned(
        new CompileParseOptions(
          /* path */ letters("/manifest.js"),
          /* scriptKind */ null,
          /* experimentalDecorators */ false,
          /* everyFileIsAModule */ false,
          /* readsJsdoc */ false,
          /* acceptsLegacyOctal */ false,
          /* ignoresPureComments */ false,
        ),
      );
      const literal = pinned(concat(letters("("), text, letters(");")));
      const hir = parseForCompile(parseOptions, literal.bytes(), atoms);
      const range = hir.body.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      const first = rangeFrom < to && !hir.hasErrors ? stmtIdFrom(ids[rangeFrom]) : null;
      const stmtKind = first !== null ? hir.stmts[first].kind : null;
      if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Expr)) return;
      const root = stmtKind.value;
      const fieldsOf = (object: ExprId): Span<PropId> => {
        const kind = hir.exprs[object].kind;
        if (kind.kind === ExprKindTag.Object) return kind.value;
        return Span.defaultPropId();
      };
      const textOf2 = (value: ExprId): Bytes | null => {
        const kind = hir.exprs[value].kind;
        if (kind.kind === ExprKindTag.String) {
          const text = kind.value;
          return atoms.bytes(text);
        }
        return null;
      };
      const ways = pinned(new Vec<Bytes>());
      const self = fieldsOf(root);
      const fromStart = self.start;
      const end = (self.start + self.len) >>> 0;
      for (let i = fromStart; i < end; i++) {
        const field = hir.props[propIdFrom(i)];
        const key = field.key;
        if (key.kind !== PropKeyKind.Name) continue;
        const name = key.value;
        const self2 = fieldsOf(field.value);
        const from2 = self2.start;
        const end2 = (self2.start + self2.len) >>> 0;
        const bytes = atoms.bytes(name);
        if (isText(bytes, "main") || isText(bytes, "module") || isText(bytes, "bin")) {
          const text = textOf2(field.value);
          if (text !== null) ways.push(text);
          for (let i2 = from2; i2 < end2; i2++) {
            const text = textOf2(hir.props[propIdFrom(i2)].value);
            if (text === null) continue;
            ways.push(text);
          }
        } else if (isText(bytes, "exports")) {
          const nested = pinned(vecOf<u32>([field.value]));
          while (nested.length > 0) {
            const value = nested.pop();
            const way = textOf2(value);
            if (way !== null && !containsChar(way, ch("*"))) ways.push(way);
            const self3 = fieldsOf(value);
            const fromStart = self3.start;
            const end = (self3.start + self3.len) >>> 0;
            for (let i2 = fromStart; i2 < end; i2++) nested.push(hir.props[propIdFrom(i2)].value);
            const kind = hir.exprs[value].kind;
            if (kind.kind === ExprKindTag.Array) {
              const range = kind.value.range();
              const ids = hir.ids;
              const [rangeFrom, to] = range;
              for (let i2 = rangeFrom; i2 < to; i2++) nested.push(exprIdFrom(ids[i2]));
            }
          }
        } else if (isText(bytes, "dependencies") || isText(bytes, "peerDependencies") || isText(bytes, "optionalDependencies")) {
          for (let i2 = from2; i2 < end2; i2++) {
            const atom = propKeyName(hir.props[propIdFrom(i2)].key);
            if (atom === null) continue;
            const value = pinned(Buf.of(atoms.bytes(atom)));
            this.packagesOfProduct.insert(value);
          }
        }
      }
      if (ways.length === 0) ways.push(letters("index.js"));
      for (const way of ways.all()) {
        const way2 = stripPrefix(way, "./") ?? way;
        this.waysIntoProject.insert(inside(folder, way2));
      }
      return;
    } finally {
      session.drop();
    }
  }

  static aboveTestFiles(options: Pinned<Options>): Pinned<Manifests> {
    const manifests = Manifests.default();
    const seen = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const testFile of options.load.testFiles.all()) {
      const testFile2 = pinned(fromArgument(options.code.workingDirectory.bytes(), testFile.bytes()));
      const iterator = pinned(ancestors(parentDirectory(testFile2.bytes())));
      for (let folder = iterator.iteratorNext(); folder !== null; folder = iterator.iteratorNext()) {
        if (!seen.insert(Buf.of(folder))) break;
        const path = pinned(inside(folder, letters("package.json")));
        const text = readFile(options.load.inMemoryFiles.all(), path.bytes());
        if (text !== null) manifests.read(folder, text.bytes());
      }
    }
    return manifests;
  }
}

function packageOf(path: Bytes): Bytes {
  const at = lastIndexOf(path, AOT_TEST_RUNS_FILES_OF_RUN_PACKAGE_OF_FOLDER);
  if (at === null) return NOTHING;
  const name = path.subarray(at + AOT_TEST_RUNS_FILES_OF_RUN_PACKAGE_OF_FOLDER.length);
  const parts = split(name, letters("/"));
  const bytes = parts.next();
  const first = bytes !== null ? bytes.length : 0;
  const starts = startsWithText(name, "@");
  let length: usize;
  if (starts) {
    const x = first + 1;
    const bytes = parts.next();
    length = x + (bytes !== null ? bytes.length : 0);
  } else {
    length = first;
  }
  return path.subarray(0, Math.min(at + AOT_TEST_RUNS_FILES_OF_RUN_PACKAGE_OF_FOLDER.length + length, path.length));
}

const AOT_TEST_RUNS_FILES_OF_RUN_PACKAGE_OF_FOLDER: Bytes = bytesOf("/node_modules/");

function nameOfPackage(package_: Bytes): Bytes {
  "use inline";
  const at = lastIndexOf(package_, NAME_OF_PACKAGE_FOLDER);
  if (at !== null) return package_.subarray(at + NAME_OF_PACKAGE_FOLDER.length);
  return NOTHING;
}

const NAME_OF_PACKAGE_FOLDER: Bytes = bytesOf("/node_modules/");

class Folder implements Value {
  constructor(
    readonly files: Pinned<Vec<Pinned<Buf>>>,
    readonly folders: Pinned<Vec<Pinned<Buf>>>,
  ) {}
}

function list(path: Bytes): Folder {
  const found = new Folder(new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>());
  const result = caught(() => Dir.open(path), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return found;
  using folder = result;
  const entries = iterate(folder.fd);
  for (;;) {
    const entry = caught(() => entries.next(), ThrownSysErrorError);
    if (!(!(entry instanceof ThrownSysErrorError) && entry !== null)) break;
    const name = entry.name;
    const kind = entry.kind;
    if (kind === UtilFileKind.File) {
      found.files.push(Buf.of(name));
    } else if (kind === UtilFileKind.Directory && !isText(name, "node_modules") && !startsWithText(name, ".")) {
      found.folders.push(Buf.of(name));
    }
  }
  return found;
}

class CodeOnDisk implements Value {
  constructor(
    readonly root: Bytes,
    readonly inMemoryFiles: Lasting<[Pinned<Buf>, Pinned<Buf>][]>,
    readonly isCompiled: (a: Bytes) => boolean,
    readonly waysIntoProject: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
    readonly inParallel: (a: usize, b: (a: usize) => void) => void,
    readonly threadCount: usize,
  ) {}
}

function listCodeThatRunDoesNotReach(disk: CodeOnDisk): Vec<Pinned<Buf>> {
  const root = disk.root;
  const unread = pinned(new Vec<Pinned<Buf>>());
  let folders: Pinned<Vec<Pinned<Buf>>> = vecOf([Buf.of(root)]);
  while (folders.length !== 0) {
    const listOne = (folder: Pinned<Buf>): [Pinned<Buf>, Folder] => {
      const listed = list(toNative(folder.bytes()));
      return [folder, listed];
    };
    const level = folders;
    folders = new Vec<Pinned<Buf>>();
    const all = mapEach(level, disk.inParallel, listOne).all();
    for (const [folder, listed] of all) {
      for (const folder2 of listed.folders.all()) folders.push(inside(folder.bytes(), folder2.bytes()));
      for (const file of listed.files.all()) unread.push(inside(folder.bytes(), file.bytes()));
    }
  }
  for (const inMemoryFile of disk.inMemoryFiles) {
    const path = pinned(fromNative(inMemoryFile[0].bytes()));
    const below = stripPrefixBytes(path.bytes(), root);
    if (!(below !== null && startsWithText(below, "/") && !isInNodeModules(path.bytes()))) continue;
    unread.push(path);
  }
  unread.retain(path => withoutExtension(path.bytes()).length < path.length && !disk.isCompiled(path.bytes()));
  sharedSortUnstable10(unread.all());
  unread.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  return unread.moved();
}

function listSpellings(file: Bytes): Vec<Pinned<Buf>> {
  const stem = withoutExtension(file);
  const spellings = pinned(vecOf<Pinned<Buf>>([Buf.of(file), Buf.of(stem)]));
  for (const end of [letters(".js"), letters(".jsx"), letters(".mjs"), letters(".cjs")] as const) spellings.push(concat(stem, end));
  const rest = stripSuffix(stem, "/index");
  if (rest !== null) spellings.push(Buf.of(rest));
  return spellings.moved();
}

class Written implements Value {
  constructor(
    public takesFromTestRunner: boolean,
    readonly paths: Inline<Pinned<Vec<[Pinned<Buf>, boolean]>>>,
  ) {}

  static default(): Pinned<Written> {
    return new Written(false, new Vec<[Pinned<Buf>, boolean]>());
  }
}

function isRelative(text: Bytes): boolean {
  "use inline";
  return startsWithText(text, "./") || startsWithText(text, "../") || isText(text, ".") || isText(text, "..");
}

/**
 * An import site of the file may have a specifier that stands in no statement and no string of the file, or may stand in
 * a statement that never runs. Only folding and the scan of the calls find such a site.
 */
function hasSitesThatNeedFolding(hir: Pinned<FileInInArena>, atoms: Pinned<Interner>): boolean {
  const namesLoader = (name: SemaAtom): boolean => name === require || name === createRequire;
  const keyNamesLoader = (key: PropKey): boolean => {
    const atom = propKeyName(key);
    return atom !== null && namesLoader(atom);
  };
  const list = hir.importEquals;
  if (
    (list !== null ? list.all() : []).length !== 0 ||
    hir.importSpecs.some(x => namesLoader(x.imported)) ||
    hir.patProps.some(x => keyNamesLoader(x.key))
  )
    return true;
  let jumps: boolean = false;
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    const kind = hir.stmts[statement].kind;
    switch (kind.kind) {
      case StmtKindTag.Import:
      case StmtKindTag.ExportNamed:
      case StmtKindTag.ExportStar:
        if (jumps) return true;
        break;
      case StmtKindTag.If:
      case StmtKindTag.While:
      case StmtKindTag.DoWhile:
      case StmtKindTag.For:
      case StmtKindTag.ForIn:
      case StmtKindTag.ForOf:
      case StmtKindTag.Switch:
      case StmtKindTag.Try:
      case StmtKindTag.Block:
      case StmtKindTag.Labeled:
      case StmtKindTag.Throw:
      case StmtKindTag.Return:
        jumps = true;
        continue;
    }
  }
  const isString = (operand: ExprId | null): boolean => {
    return operand === null || hir.exprs[operand].kind.kind === ExprKindTag.String;
  };
  return hir.exprs.some(x => {
    const f = (node: Expr): boolean => {
      const kind = node.kind;
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const name = kind.value;
          return namesLoader(name);
        }
        case ExprKindTag.String: {
          const text = kind.value;
          return isTestModule(atoms.bytes(text));
        }
        case ExprKindTag.Dot:
          return namesLoader(kind.name);
        case ExprKindTag.ImportCall: {
          const args = kind.args;
          const [from2, to]: [usize, usize] = args.range();
          const range = args.range();
          const ids = hir.ids;
          const [rangeFrom, rangeTo] = range;
          return !isString(rangeFrom < rangeTo ? exprIdFrom(ids[rangeFrom]) : null);
        }
        case ExprKindTag.Call: {
          const call = kind.value;
          const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
          const key = fileInMemberKey(hir, callee);
          if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return false;
          const object = key[0];
          const name = getValueOfMemberKey(key[1]);
          const mayLoad2 =
            [getBuiltinModule, module, mock, doMock, importActual, importMock, requireActual, requireMock, createMockFromModule].includes(
              name,
            ) ||
            namesLoader(name) ||
            (name === resolve && hir.exprs[fileInSkipTypeAssertions(hir, object)].kind.kind === ExprKindTag.ImportMeta);
          if (!mayLoad2) return false;
          const [from2, to]: [usize, usize] = hir.calls[call].args.range();
          const range = hir.calls[call].args.range();
          const ids = hir.ids;
          const [rangeFrom, rangeTo] = range;
          return !isString(rangeFrom < rangeTo ? exprIdFrom(ids[rangeFrom]) : null);
        }
        default:
          return false;
      }
    };
    return f(x);
  });
}

class SitesOfFile implements Value {
  constructor(
    /** The specifier, and whether the site exports what it imports again. */
    readonly specifiers: Pinned<Vec<[SemaAtom, boolean]>>,
    /** The file evaluates a name that the test runner gives every file, and declares nothing under it. */
    readonly hasTestRunnerName: boolean,
  ) {}

  static ofBoundFile(
    hir: Pinned<FileInInArena>,
    bound: Pinned<BoundInInArena>,
    specifiers: Pinned<Vec<[SemaAtom, boolean]>>,
    given: Lasting<SemaAtom[]>,
  ): SitesOfFile {
    const isFree = ([expression, node]: [ExprId, Expr]): boolean => {
      const kind = node.kind;
      return (
        kind.kind === ExprKindTag.Ident &&
        given.includes(kind.value) &&
        bound.isEvaluatedIdent(expression) &&
        bound.binding(expression).kind === BindingTag.Free
      );
    };
    const all = hir.exprs;
    const count = all.length;
    return new SitesOfFile(specifiers, !bound.ranOutOfStack && anyFrom(0, count, i => isFree([i, all[i]])));
  }
}

function bindOptions(): BindOptions {
  return new BindOptions(
    /* emitStandardClassFields */ false,
    /* beforeEs2020 */ false,
    /* beforeEs2017 */ false,
    RuntimeBindOptions.default(),
  );
}

function exportsAgain(kind: ImportSiteKind): boolean {
  "use inline";
  if (kind.kind === ImportSiteKindTag.ExportFrom || kind.kind === ImportSiteKindTag.ExportStar) return true;
  return false;
}

function listSpecifiers(sites: Pinned<Vec<[ImportSiteKind, SemaAtom]>>): Vec<[SemaAtom, boolean]> {
  const all = sites.all();
  const vec = pinned(new Vec<[u32, boolean]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([item[1], exportsAgain(item[0])]);
  return vec.moved();
}

/**
 * Where a string spells a path that is exported again, it depends on the call around the string whether that is a site of
 * its own.
 */
function spellsExportedPath(hir: Pinned<FileInInArena>, specifiers: Lasting<[SemaAtom, boolean][]>): boolean {
  const isExportedAgain = (text: SemaAtom): boolean => {
    let left = specifiers;
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (!item[1]) continue;
      if (item[0] === text) {
        found = true;
        break;
      }
    }
    return found;
  };
  const found = hir.exprs.some(item => {
    const kind = item.kind;
    return kind.kind === ExprKindTag.String && atomIsSome(kind.value) && isExportedAgain(kind.value);
  });
  return found;
}

function findSitesOfFile(
  hir: Pinned<FileInInArena>,
  fold: Pinned<FoldInputs>,
  given: Lasting<SemaAtom[]>,
  atoms: Pinned<Interner>,
): SitesOfFile {
  if (!hasSitesThatNeedFolding(hir, atoms)) {
    const found = findSitesByName(hir, fold, given);
    if (found !== null) {
      const specifiers = pinned(listSpecifiers(found.sites));
      if (!spellsExportedPath(hir, specifiers.all())) return new SitesOfFile(specifiers, found.hasFreeName);
    }
  }
  return bindAndFindSites(hir, fold, given, atoms);
}

function bindAndFindSites(
  hir: Pinned<FileInInArena>,
  fold: Pinned<FoldInputs>,
  given: Lasting<SemaAtom[]>,
  atoms: Pinned<Interner>,
): SitesOfFile {
  if (!hasSitesThatNeedFolding(hir, atoms)) {
    const bound = bindFile(hir, bindOptions(), fold, atoms);
    if (!bound.ranOutOfStack && !bound.runtime.dependsOnSloppyMode()) {
      const specifiers = pinned(listSpecifiers(findStatementSites(hir, bound, fold)));
      if (!spellsExportedPath(hir, specifiers.all())) return SitesOfFile.ofBoundFile(hir, bound, specifiers, given);
    }
  }
  return findSitesByAnalysis(hir, fold, given, atoms);
}

function findSitesByAnalysis(
  hir: Pinned<FileInInArena>,
  fold: Pinned<FoldInputs>,
  given: Lasting<SemaAtom[]>,
  atoms: Pinned<Interner>,
): SitesOfFile {
  const file = inputsOfFileThatNobodyDescribes();
  const [bound, analysis]: [Pinned<BoundInInArena>, Pinned<FileAnalysis>] = analyzeFile(hir, bindOptions(), fold, file, atoms);
  const all = analysis.importSites;
  const specifiers = pinned(new Vec<[u32, boolean]>());
  for (const item of all) {
    const specifier = item.specifier;
    const atom: [SemaAtom, boolean] | null =
      specifier.kind === ImportSpecifierKind.Constant ? [specifier.value, exportsAgain(item.kind)] : null;
    if (atom === null) continue;
    specifiers.push(atom);
  }
  return SitesOfFile.ofBoundFile(hir, bound, specifiers, given);
}

function readWhatFileWrites(path: Bytes, text: Bytes, atoms: Pinned<Interner>): Pinned<Written> {
  return readWhatFileWritesBy(findSitesOfFile, path, text, atoms);
}

function readWhatFileWritesBy(
  findSites: (a: Pinned<FileInInArena>, b: Pinned<FoldInputs>, c: Lasting<SemaAtom[]>, d: Pinned<Interner>) => SitesOfFile,
  path: Bytes,
  text: Bytes,
  atoms: Pinned<Interner>,
): Pinned<Written> {
  const session = pinned(Session.new());
  try {
    const parseOptions = pinned(
      new CompileParseOptions(
        path,
        /* scriptKind */ null,
        /* experimentalDecorators */ false,
        /* everyFileIsAModule */ false,
        /* readsJsdoc */ false,
        /* acceptsLegacyOctal */ true,
        /* ignoresPureComments */ false,
      ),
    );
    const text2 = allocSliceCopy2(text);
    const hir = parseForCompileIn([true, session], parseOptions, text2, atoms);
    const kind = hir.kind;
    if (kind === SemaHirFileKind.Json || kind === SemaHirFileKind.Declaration) return Written.default();
    hir.text = { kind: CowKind.Borrowed, value: text2 } as Cow<Bytes, Pinned<Buf>>;
    const fold = pinned(FoldInputs.new(FoldOptions.default()));
    const given = pinned(new Vec<u32>());
    given.reserve(JEST_GLOBALS.length);
    for (const item of JEST_GLOBALS) given.push(atoms.intern(bytesOf(item)));
    const sites = findSites(hir, fold, given.all(), atoms);
    const specifiers = sites.specifiers;
    const written = pinned(new Written(sites.hasTestRunnerName, new Vec<[Pinned<Buf>, boolean]>()));
    const folder = parentDirectory(path);
    const all = specifiers.all();
    for (const [specifier, exportsAgain2] of all) {
      const atomsSpecifier = atoms.bytes(specifier);
      written.takesFromTestRunner ||= isTestModule(atomsSpecifier);
      if (isRelative(atomsSpecifier)) {
        const path = pinned(fromArgument(folder, atomsSpecifier));
        written.paths.push([path, !exportsAgain2]);
      }
    }
    const bufs = written.paths.all();
    const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const buf of bufs) {
      const value = pinned(buf[0].clone());
      set.insert(value);
    }
    for (const node of hir.exprs) {
      const kind = node.kind;
      if (kind.kind === ExprKindTag.String) {
        const text = kind.value;
        if (isRelative(atoms.bytes(text))) {
          const path = pinned(fromArgument(folder, atoms.bytes(text)));
          if (!set.has(path)) written.paths.push([path, true]);
        }
      }
    }
    return written;
  } finally {
    session.drop();
  }
}

function findLastWord(file: Bytes): Bytes {
  const word = withoutExtension(basename(file));
  if (isText(word, "index")) return basename(parentDirectory(file));
  return word;
}

class LastWords implements Value {
  constructor(
    readonly numbers: Inline<Pinned<HashMap<Bytes, u32, typeof OfBytes4>>>,
    public longest: usize,
    /** The words of the files that are asked about have the numbers below this. */
    public numberAsked: u32,
  ) {}
}

/** The words that `text` writes. `null` where one of them is of a file that is asked about: the look ends there. */
function findLastWordsWritten(text: Bytes, words: Pinned<LastWords>): WordsWritten | null {
  const written = pinned(new Vec<u32>());
  const levelsOfIndexFiles = pinned(new Vec<u32>());
  let climbed: u32 | null = null;
  const iterator: Pinned<SplitAnyIterator> = splitAny(text, letters("/\"'`"));
  for (let part: Bytes | null = iterator.next(); part !== null; part = iterator.next()) {
    if (climbed !== null && isText(withoutExtension(part), "index")) levelsOfIndexFiles.push(climbed);
    climbed =
      part.length === 1 && part[0] === ch(".")
        ? (climbed ?? 0)
        : isText(part, "..")
          ? ((climbed ?? 0) + 1) >>> 0
          : part.length === 0
            ? climbed
            : null;
    if (climbed !== null) {
      const end = addressOfBytes(part) - addressOfBytes(text) + part.length;
      if (end < text.length && text[end] !== ch("/")) levelsOfIndexFiles.push(climbed);
    }
    if (part.length > words.longest + LONGEST_EXTENSION) continue;
    const shorter: Bytes = withoutExtension(part);
    const shorter2: Bytes | null = shorter.length < part.length ? shorter : null;
    const all: Lasting<(Bytes | null)[]> = [part, shorter2];
    for (const spelled of all) {
      if (spelled === null) continue;
      const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
      state.writeUsize(spelled.length);
      state.write(spelled);
      const wordsIsSame: usize | null = words.numbers.rows.places.find(state.finish(), (i: usize): boolean =>
        isSame(words.numbers.rows.keys.room[i], spelled),
      );
      if (wordsIsSame !== null) {
        const number = words.numbers.rows.values.room[wordsIsSame];
        if (number < words.numberAsked) return null;
        written.push(number);
      }
    }
  }
  sortPart(written.room, 0, written.length, (x, y) => orderOf(x, y));
  written.dedup((x, y) => x === y);
  return new WordsWritten(written, levelsOfIndexFiles);
}

const LONGEST_EXTENSION: usize = 4;

class WordsWritten implements Value {
  constructor(
    readonly numbers: Pinned<Vec<u32>>,
    readonly levelsOfIndexFiles: Pinned<Vec<u32>>,
  ) {}

  static default(): WordsWritten {
    "use inline";
    return new WordsWritten(new Vec<u32>(), new Vec<u32>());
  }
}

const enum FirstReadingKind {
  Words,
  WritesWordAskedAbout,
}
type FirstReading =
  | { readonly kind: FirstReadingKind.Words; readonly value: WordsWritten }
  | { readonly kind: FirstReadingKind.WritesWordAskedAbout; readonly value: Pinned<Buf> };

function notePathsWritten(
  importers: Pinned<HashMap<Pinned<Buf>, Pinned<Vec<[usize, boolean]>>, typeof OfBuf>>,
  file: usize,
  written: Pinned<Written>,
): void {
  const all = written.paths.all();
  for (const [path, takesForItself] of all) {
    const entryImporters = importers.getOrInsertWith(path, () => new Vec<[usize, boolean]>());
    entryImporters.push([file, takesForItself]);
  }
}

function findImportersOutsideRun(disk: CodeOnDisk, asked: Lasting<Pinned<Buf>[]>): Vec<Pinned<Buf> | null> {
  const unread = pinned(listCodeThatRunDoesNotReach(disk));
  const inMemoryFiles = disk.inMemoryFiles;
  const sought = pinned(vecOf<Pinned<Buf>>(asked.map(x => pinned(x.clone()))));
  const isImported = pinned(vecOf(filled(sought.length, false)));
  const each = pinned(new Vec<[usize, boolean]>());
  const imports = pinned(vecOf(madeTimes(sought.length, (): Pinned<Vec<[usize, boolean]>> => each.clone())));
  const placeInSought = pinned(vecOf(filled<usize | null>(unread.length, null)));
  const words = pinned(new LastWords(HashMap.default2(OfBytes4), 0, 0));
  const all = unread.all();
  let count = 0;
  for (const place of asked) {
    const i = count++;
    const number = words.numbers.rows.keys.length >>> 0;
    const word = findLastWord(place.bytes());
    words.numbers.findOrInsert(word, number);
    words.longest = Math.max(words.longest, word.length);
    if (i < asked.length) words.numberAsked = words.numbers.rows.keys.length >>> 0;
  }
  for (const place of all) {
    const i = count++;
    const number = words.numbers.rows.keys.length >>> 0;
    const word = findLastWord(place.bytes());
    words.numbers.findOrInsert(word, number);
    words.longest = Math.max(words.longest, word.length);
    if (i < asked.length) words.numberAsked = words.numbers.rows.keys.length >>> 0;
  }
  const numbers = words.numbers;
  const readFirst = (path: Pinned<Buf>): FirstReading => {
    const text = readFile(inMemoryFiles, path.bytes());
    if (text === null) {
      return { kind: FirstReadingKind.Words, value: WordsWritten.default() };
    }
    const written = findLastWordsWritten(text.bytes(), words);
    if (written !== null) {
      return { kind: FirstReadingKind.Words, value: written };
    }
    return { kind: FirstReadingKind.WritesWordAskedAbout, value: text };
  };
  const firstReadings = pinned(mapEach(pinned(vecOf(unread.all().slice())), disk.inParallel, readFirst));
  const each2 = pinned(new Vec<u32>());
  const writers = pinned(vecOf(madeTimes(numbers.rows.keys.length, (): Pinned<Vec<u32>> => each2.clone())));
  const writersOfIndexFiles = pinned(HashMap.default2<Pinned<Buf>, Pinned<Vec<u32>>, typeof OfBuf>(OfBuf));
  const isParsed = pinned(vecOf(filled(unread.length, false)));
  const takesFromTestRunner = pinned(vecOf(filled(unread.length, false)));
  const importersBySpelling = pinned(HashMap.default2<Pinned<Buf>, Pinned<Vec<[usize, boolean]>>, typeof OfBuf>(OfBuf));
  const textsToParse = pinned(new Vec<[u32, Pinned<Buf>]>());
  const firstReadings2 = firstReadings.all();
  for (let file = 0; file < firstReadings2.length; file++) {
    const reading = firstReadings2[file];
    if (reading.kind === FirstReadingKind.Words) {
      const written = reading.value;
      for (const word of written.numbers.all()) {
        writers.room[word].push(file >>> 0);
      }
      for (const levels of written.levelsOfIndexFiles.all()) {
        const folders = pinned(ancestors(parentDirectory(unread.room[file].bytes())));
        let folder: Bytes | null = null;
        let count = 0;
        for (let next = folders.iteratorNext(); next !== null; next = folders.iteratorNext()) {
          if (!(count++ >= levels)) continue;
          folder = next;
          break;
        }
        if (folder !== null) {
          const x = writersOfIndexFiles.getOrInsertWith(inside(folder, letters("index")), () => new Vec<u32>());
          x.push(file >>> 0);
        }
      }
    } else {
      const text = reading.value;
      textsToParse.push([file >>> 0, text]);
    }
  }
  const counts = pinned(
    new CodeOutsideRun(
      /* files */ unread.length,
      /* parsedAtFirst */ textsToParse.length,
      /* parsedLater */ 0,
      /* importWhatIsSought */ 0,
      /* takeFromTestRunner */ 0,
    ),
  );
  sharedSortUnstableByKey<[u32, Pinned<Buf>], [usize, u32]>(
    textsToParse.all(),
    given => {
      const [file, text] = given;
      return [text.length, file];
    },
    reverseUsizeAndU32CmpOrd2,
  );
  const end = disk.threadCount;
  const sessionsOfAtoms = pinned(new Vec<Pinned<Session>>());
  sessionsOfAtoms.reserve(end);
  for (let i = 0; i < end; i++) {
    sessionsOfAtoms.push(Session.new());
  }
  try {
    const atoms = pinned(InternerPerThread.newIn(sessionsOfAtoms.all()));
    const parseText = ([file, text]: [u32, Pinned<Buf>]): [u32, Pinned<Written>] => {
      const written = readWhatFileWrites(unread.room[file].bytes(), text.bytes(), atoms.own());
      return [file, written];
    };
    const parsedAtFirst = pinned(mapEach(textsToParse, disk.inParallel, parseText));
    sharedSortUnstableByKey(
      parsedAtFirst.all(),
      given => {
        const file = given[0];
        return file;
      },
      u32Cmp,
    );
    const writtens = parsedAtFirst.all();
    for (const [file, written] of writtens) {
      isParsed.room[file] = true;
      takesFromTestRunner.room[file] = written.takesFromTestRunner;
      notePathsWritten(importersBySpelling, file, written);
    }
    let firstUnread: usize = 0;
    while (firstUnread < sought.length && unread.length !== 0) {
      const from = firstUnread;
      const to = sought.length;
      firstUnread = sought.length;
      const toParse = pinned(new Vec<u32>());
      const [from2, to2]: [usize, usize] = [from, to];
      for (let i = from2; i < to2; i++) {
        const file = sought.room[i];
        const k = findLastWord(file.bytes());
        const number = numbers.lookUp(k);
        if (number !== undefined) {
          toParse.add(writers.room[number].all());
          writers.room[number].length = 0;
        }
        const k2 = withoutExtension(file.bytes());
        const writersOfIndexFilesI = writersOfIndexFiles.findBytes(k2);
        const writers2 = writersOfIndexFilesI !== null ? pinned(writersOfIndexFiles.rows.remove_6(writersOfIndexFilesI)) : null;
        if (writers2 !== null) {
          toParse.add(writers2.all());
          writers2.length = 0;
        }
      }
      sortPart(toParse.room, 0, toParse.length, (x, y) => orderOf(x, y));
      toParse.retain(given => {
        const old = isParsed.room[given];
        isParsed.room[given] = true;
        return !old;
      });
      counts.parsedLater += toParse.length;
      const parse = (file: u32): Pinned<Written> | null => {
        const path = unread.room[file];
        const text = readFile(inMemoryFiles, path.bytes());
        if (text === null) return null;
        return readWhatFileWrites(path.bytes(), text.bytes(), atoms.own());
      };
      const parsed = pinned(mapEach2(pinned(toParse.clone()), disk.inParallel, parse));
      const all = toParse.all();
      const writtens = parsed.all();
      const count = Math.min(all.length, writtens.length);
      for (let i = 0; i < count; i++) {
        const file = all[i];
        const written = writtens[i];
        if (written !== null) {
          takesFromTestRunner.room[file] = written.takesFromTestRunner;
          notePathsWritten(importersBySpelling, file, written);
        }
      }
      const found = pinned(new Vec<[usize, usize, boolean]>());
      for (let place = from; place < to; place++) {
        for (const spelling of listSpellings(sought.room[place].bytes()).all()) {
          const importers = importersBySpelling.get(spelling);
          const all: Lasting<[usize, boolean][]> = importers !== null ? importers.all() : [];
          for (const item of all) {
            found.push([item[0], place, item[1]]);
          }
        }
      }
      sharedSortUnstable8(found.all());
      const foundAll = found.all();
      for (let index = 0; index < foundAll.length; index++) {
        const [importer, imported, takesForItself] = foundAll[index];
        const at = index + 1;
        const isLastWay = at >= found.length || holdsFor(found.room[at], next => !(next[0] === importer && next[1] === imported));
        if (!isLastWay || placeInSought.room[importer] === imported) continue;
        isImported.room[imported] = true;
        if (takesFromTestRunner.room[importer]) continue;
        if (placeInSought.room[importer] === null) {
          sought.push(unread.room[importer].clone());
          isImported.push(false);
          imports.push(new Vec<[usize, boolean]>());
          placeInSought.room[importer] = sought.length - 1;
        }
        const place = placeInSought.room[importer]!;
        imports.room[place].push([imported, takesForItself]);
      }
    }
    const isImporter = (file: usize): boolean => placeInSought.room[file] !== null;
    const end = unread.length;
    let importWhatIsSought = 0;
    for (let item = 0; item < end; item++) {
      if (!isImporter(item)) continue;
      importWhatIsSought++;
    }
    counts.importWhatIsSought = importWhatIsSought;
    const all = takesFromTestRunner.all();
    let takeFromTestRunner = 0;
    for (const item of all) {
      if (!item) continue;
      takeFromTestRunner++;
    }
    counts.takeFromTestRunner = takeFromTestRunner;
    sayCodeOutsideRun(asked.length, counts);
    const takenBy = pinned(vecOf(filled<usize | null>(sought.length, null)));
    const from = asked.length;
    const soughtEnd = sought.length;
    const pending = pinned(new Vec<usize>());
    for (let item = from; item < soughtEnd; item++) {
      if (isImported.room[item]) {
        if (!disk.waysIntoProject.has(sought.room[item])) continue;
      }
      pending.push(item);
    }
    while (pending.length > 0) {
      const importer = pending.pop();
      const all = imports.room[importer].all();
      for (const [imported, takesForItself] of all) {
        if ((takesForItself || isImported.room[importer]) && takenBy.room[imported] === null) {
          const item = takenBy.room[importer];
          const through = item !== null && !takesForItself ? item : null;
          takenBy.room[imported] = through ?? importer;
          pending.push(imported);
        }
      }
    }
    const to = asked.length;
    const vec = pinned(new Vec<Pinned<Buf> | null>());
    vec.reserve(to);
    for (let i = 0; i < to; i++) {
      const importer = takenBy.room[i];
      vec.push(importer !== null ? sought.room[importer].clone() : null);
    }
    return vec.moved();
  } finally {
    for (const sessionsOfAtom of sessionsOfAtoms.all()) {
      sessionsOfAtom.drop();
    }
  }
}

export function findImportersOnDisk(
  root: Bytes,
  files: Lasting<Pinned<Buf>[]>,
  isCompiled: (a: Bytes) => boolean,
): Vec<Pinned<Buf> | null> {
  const noWays = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  const all = pinned(fromNative(root));
  const inMemoryFiles: Lasting<[Pinned<Buf>, Pinned<Buf>][]> = [];
  const disk = new CodeOnDisk(
    /* root */ all.bytes(),
    inMemoryFiles,
    path => isCompiled(toNative(path)),
    /* waysIntoProject */ noWays,
    /* inParallel */ runSerially,
    /* threadCount */ 1,
  );
  const asked = pinned(new Vec<Pinned<Buf>>());
  asked.reserve(files.length);
  for (const file of files) {
    asked.push(fromNative(file.bytes()));
  }
  const importersOutsideRun = findImportersOutsideRun(disk, asked.all()).all();
  const vec = pinned(new Vec<Pinned<Buf> | null>());
  vec.reserve(importersOutsideRun.length);
  for (const item of importersOutsideRun) {
    const f = (importer: Pinned<Buf> | null): Pinned<Buf> | null => {
      if (importer === null) return null;
      return Buf.of(toNative(importer.bytes()));
    };
    vec.push(f(item));
  }
  return vec.moved();
}

class FilesByImports implements Value {
  constructor(
    readonly files: Files,
    readonly referrers: Pinned<Vec<Pinned<Vec<FileId>>>>,
    readonly isInPackage: Pinned<Vec<boolean>>,
    readonly isOfTests: Pinned<Vec<boolean>>,
    readonly manifests: Pinned<Manifests>,
  ) {}

  findWaysIntoProduct(): Vec<FileId> {
    const files = this.files;
    const isEntryPoint = pinned(vecOf(filled(this.referrers.length, false)));
    for (const file of files.codeGraph.entryPoints) {
      isEntryPoint.room[file] = true;
    }
    const end = this.referrers.length;
    const vec = pinned(new Vec<u32>());
    for (let item = 0; item < end; item++) {
      if (!(!this.isInPackage.room[item] && !this.isOfTests.room[item])) continue;
      const referrers = this.referrers.room[item];
      const isTaken = referrers.length !== 0 || isEntryPoint.room[item];
      const runsInPackage = (referrer: FileId): boolean => this.isInPackage.room[referrer] && parsedSource(files, referrer) !== null;
      const name = files.module(item >>> 0).path.pretty;
      let holds = !isTaken;
      if (!holds) {
        holds = this.manifests.waysIntoProject.hasBytes(name);
      }
      if (!(holds || referrers.all().some(x => runsInPackage(x)))) continue;
      vec.push(item >>> 0);
    }
    return vec.moved();
  }

  findFilesThatProductComesTo(stays: Lasting<boolean[]>): Vec<boolean> {
    const files = this.files;
    const count = this.referrers.length;
    const runs = (index: usize): boolean => parsedSource(files, index >>> 0) !== null;
    const importsOf = (index: usize): Lasting<FileId[]> => {
      return files.module(index >>> 0).codeEdges;
    };
    const isImported = pinned(vecOf(filled(count, false)));
    for (const file of files.codeGraph.entryPoints) {
      isImported.room[file] = true;
    }
    for (let index = 0; index < count; index++) {
      if (!runs(index)) continue;
      for (const target of importsOf(index)) {
        if (target === index) continue;
        isImported.room[target] = true;
      }
    }
    const pending = pinned(new Vec<usize>());
    for (let item = 0; item < count; item++) {
      const begins = stays[item] || this.isInPackage.room[item] || !isImported.room[item];
      if (!(begins && !this.isOfTests.room[item] && runs(item))) continue;
      pending.push(item);
    }
    const isComeTo = pinned(vecOf(filled(count, false)));
    for (const index of pending.all()) {
      isComeTo.room[index] = true;
    }
    while (pending.length > 0) {
      const index = pending.pop();
      for (const item of importsOf(index)) {
        if (!this.isOfTests.room[item] && !isComeTo.room[item]) {
          isComeTo.room[item] = true;
          pending.push(item);
        }
      }
    }
    return isComeTo.moved();
  }

  findFilesThatTestsAloneComeTo(stays: Lasting<boolean[]>): Vec<FileId> {
    const files = this.files;
    const count = this.referrers.length;
    const mayHelp = (index: usize): boolean => !this.isInPackage.room[index] && !this.isOfTests.room[index] && !stays[index];
    const others = pinned(vecOf<u32>(filled<u32>(count, 0)));
    const isImported = pinned(vecOf(filled(count, false)));
    for (const file of files.codeGraph.entryPoints) {
      isImported.room[file] = true;
    }
    for (let index = 0; index < count; index++) {
      if (parsedSource(files, index >>> 0) === null) continue;
      const imported = pinned(vecOf(files.module(index >>> 0).codeEdges.slice()));
      sortPart(imported.room, 0, imported.length, (x, y) => fileIdCmp(x, y));
      imported.dedup((x, y) => x === y);
      for (const target of imported.all()) {
        if (target === index) continue;
        isImported.room[target] = true;
        others.room[target] = (others.room[target] + bitOf(!this.isOfTests.room[index])) >>> 0;
      }
    }
    const compiledFiles = files.codeGraph.compiledFiles;
    const found = pinned(new Vec<u32>());
    for (const compiledFile of compiledFiles) {
      if (!(mayHelp(compiledFile) && isImported.room[compiledFile] && others.room[compiledFile] === 0)) continue;
      found.push(compiledFile);
    }
    let next: usize = 0;
    for (;;) {
      if (next >= found.length) break;
      const file = found.room[next];
      next++;
      const imported = pinned(vecOf(files.module(file).codeEdges.slice()));
      sortPart(imported.room, 0, imported.length, (x, y) => fileIdCmp(x, y));
      imported.dedup((x, y) => x === y);
      for (const target of imported.all()) {
        if (target === file) continue;
        others.room[target] = (others.room[target] - 1) >>> 0;
        if (others.room[target] === 0 && mayHelp(target) && filesIsCompiled(files, target)) found.push(target);
      }
    }
    return found.moved();
  }
}

function loadsWhatItIsTold(files: Files, file: FileId): boolean {
  const source = parsedSource(files, file);
  const holds =
    source !== null &&
    (source.contents.names.loadsByUnknownName ||
      source.contents.names.loadsByUnknownPath ||
      source.contents.names.unknownNamesAt.length !== 0 ||
      resolveLoadsThroughImportedLoaders(files, file));
  return holds;
}

function onlyHandsNamesOn(files: Files, file: FileId): boolean {
  const hir = files.hir(file);
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  const vec = pinned(new Vec<StmtKind>());
  vec.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) {
    vec.push(hir.stmts[stmtIdFrom(all[i])].kind);
  }
  let statements = vec.all();
  if (statements.length === 0) return false;
  let found: boolean = true;
  for (;;) {
    const left = statements;
    if (left.length === 0) break;
    statements = subarray(left, 1);
    const kind = left[0];
    const holds =
      kind.kind === StmtKindTag.ExportNamed
        ? hir.exports[kind.value].hasModuleSpecifier
        : kind.kind === StmtKindTag.ExportStar
          ? true
          : false;
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

function asksForWhatTestsAreGiven(files: Files, file: FileId): boolean {
  const source = parsedSource(files, file);
  if (source === null) return true;
  const builtins = source.builtins;
  return (
    loadsWhatItIsTold(files, file) ||
    source.ofRun.runsUnseenCode ||
    builtins.replacedMembers.length !== 0 ||
    builtins.openedHolders.length !== 0
  );
}

export function findWhoseFiles(input: RunInput): [Pinned<Vec<WhoseFile>>, Pinned<Vec<boolean>>] {
  const { files, options } = input;
  const count = files.modules.length;
  if (!options.aot.onlyTestsLoadCodeFromDisk) return [vecOf(filled(count, WhoseFile.OfTests)), vecOf(filled(count, false))];
  const compiled = (): Lasting<FileId[]> => {
    return files.codeGraph.compiledFiles;
  };
  const listed = findFilesListedByRunner(input);
  const each = pinned(new Vec<u32>());
  const byImports = new FilesByImports(
    files,
    /* referrers */ vecOf<Pinned<Vec<u32>>>(madeTimes(count, (): Pinned<Vec<u32>> => each.clone())),
    /* isInPackage */ vecOf<boolean>(filled<boolean>(count, false)),
    /* isOfTests */ vecOf<boolean>(filled<boolean>(count, false)),
    Manifests.aboveTestFiles(options),
  );
  for (let index = 0; index < count; index++) {
    const module = files.module(index);
    const next = isInNodeModules(module.path.pretty);
    byImports.isInPackage.room[index] = next;
    const all = module.edges;
    const codeEdges = module.codeEdges;
    for (const target of all) {
      byImports.referrers.room[target].push(index);
    }
    for (const target of codeEdges) {
      byImports.referrers.room[target].push(index);
    }
  }
  const all = listed.testFiles.all();
  const listedAll = listed.preloads.all();
  for (const file of all) {
    byImports.isOfTests.room[file] = true;
  }
  for (const file of listedAll) {
    byImports.isOfTests.room[file] = true;
  }
  for (const file of compiled()) {
    if (!!byImports.isInPackage.room[file]) continue;
    const source = parsedSource(files, file);
    byImports.isOfTests.room[file] ||= source === null || source.ofRun.takesFromTestRunner;
  }
  const isOfTestsByItself = pinned(byImports.isOfTests.clone());
  const isOfProductForSure = pinned(vecOf(filled(count, false)));
  for (const file of byImports.findWaysIntoProduct().all()) {
    isOfProductForSure.room[file] = true;
  }
  let helpers: Pinned<Vec<FileId>> = byImports.findFilesThatTestsAloneComeTo(isOfProductForSure.all());
  let productComesTo: Pinned<Vec<boolean>> = byImports.findFilesThatProductComesTo(isOfProductForSure.all());
  const left = compiled();
  const askedOf = pinned(new Vec<u32>());
  for (const item of left) {
    if (!(!productComesTo.room[item] && !byImports.isInPackage.room[item] && !byImports.isOfTests.room[item])) continue;
    askedOf.push(item);
  }
  if (askedOf.length !== 0) {
    const nameOf2 = (file: FileId): Bytes => files.module(file).path.pretty;
    const asked = mappedList<u32, Pinned<Buf>>(askedOf.all(), item => Buf.of(nameOf2(item)));
    sharedSortUnstable10(asked.all());
    asked.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    const disk = new CodeOnDisk(
      /* root */ options.code.workingDirectory.bytes(),
      options.load.inMemoryFiles.all(),
      path => {
        const file = files.byPath.get(path);
        return file !== null && filesIsCompiled(files, file);
      },
      byImports.manifests.waysIntoProject,
      input.inParallel,
      options.threadCount(),
    );
    const importers = pinned(findImportersOutsideRun(disk, asked.all()));
    const isImportedOutsideRun = (file: FileId): boolean => {
      const position = searchBy(asked.all(), it => orderOfBytes(it.bytes(), nameOf2(file)));
      return !(position instanceof ThrownUsize) && importers.room[position] !== null;
    };
    const all = askedOf.all();
    const taken = pinned(new Vec<u32>());
    for (const item of all) {
      if (!isImportedOutsideRun(item)) continue;
      taken.push(item);
    }
    if (taken.length !== 0) {
      for (const file of taken.all()) {
        isOfProductForSure.room[file] = true;
      }
      helpers = byImports.findFilesThatTestsAloneComeTo(isOfProductForSure.all());
      productComesTo = byImports.findFilesThatProductComesTo(isOfProductForSure.all());
    }
  }
  const isBehindHelper = pinned(vecOf(filled(count, false)));
  for (const file of helpers.all()) {
    const next = byImports.referrers.room[file]
      .all()
      .some(
        x => !byImports.isOfTests.room[x] && parsedSource(files, x) !== null && (isBehindHelper.room[x] || !onlyHandsNamesOn(files, x)),
      );
    isBehindHelper.room[file] = next;
  }
  helpers.retain(file => !isBehindHelper.room[file] || asksForWhatTestsAreGiven(files, file));
  const helpersAll = helpers.all();
  let behindHelpers = 0;
  for (const item of helpersAll) {
    if (!isBehindHelper.room[item]) continue;
    behindHelpers++;
  }
  for (const file of helpers.all()) {
    byImports.isOfTests.room[file] = true;
  }
  const { isInPackage, isOfTests, manifests } = byImports;
  const left2 = compiled();
  const taken = pinned(new Vec<u32>());
  for (const item of left2) {
    if (!(!isOfTests.room[item] && !isInPackage.room[item] && productComesTo.room[item])) continue;
    taken.push(item);
  }
  const isOfProduct = pinned(findFilesLoadedFrom(files, taken, file => isOfTests.room[file]));
  const packageOfFile = (file: FileId): Bytes => packageOf(files.module(file).path.pretty);
  const left3 = compiled();
  const vec = pinned(new Vec<u32>());
  for (const item of left3) {
    if (isInPackage.room[item]) {
      const value = nameOfPackage(packageOfFile(item));
      if (manifests.packagesOfProduct.findBytes(value) === null) continue;
    } else if (isOfTestsByItself.room[item]) continue;
    vec.push(item);
  }
  const reached = pinned(findFilesLoadedFrom(files, vec, file => isOfTestsByItself.room[file]));
  const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (let value = 0; value < count; value++) {
    if (!reached.room[value]) continue;
    const value2 = packageOfFile(value >>> 0);
    set.insert(value2);
  }
  const whose = pinned(vecOf(filled(count, WhoseFile.OfNeither)));
  const rejectsUncompiledCode = pinned(vecOf(filled(count, false)));
  for (const file of compiled()) {
    const isOfTest = isOfTests.room[file];
    const item = isOfProduct.room[file];
    whose.room[file] = isOfTest ? WhoseFile.OfTests : !isOfTest && item ? WhoseFile.OfProduct : WhoseFile.OfNeither;
    let isInPackageItem = isInPackage.room[file];
    if (isInPackageItem) {
      const value = packageOfFile(file);
      isInPackageItem = !set.has(value);
    }
    const loadsForTestsAlone = isInPackageItem && loadsWhatItIsTold(files, file);
    rejectsUncompiledCode.room[file] = !isOfTests.room[file] && !loadsForTestsAlone;
  }
  const countOf = (side: WhoseFile): usize => {
    const left = compiled();
    let count = 0;
    for (const item of left) {
      if (whose.room[item] !== side) continue;
      count++;
    }
    return count;
  };
  sayWhoseFiles(countOf(WhoseFile.OfTests), behindHelpers, countOf(WhoseFile.OfProduct), countOf(WhoseFile.OfNeither));
  return [whose, rejectsUncompiledCode];
}
