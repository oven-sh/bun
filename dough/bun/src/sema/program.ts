"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, stripPrefixBytes, stripSuffix } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWith,
  endsWithText,
  isAsciiDigit,
  isAsciiLetter,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
} from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, failureOf, holdsFor, isSomeAnd, orderOf, unreachable } from "../../rust/core.ts";
import { formatted, saturatingAddUsize } from "../../rust/formatting.ts";
import { isAscii } from "../../rust/highway.ts";
import { divCeil } from "../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, at2, either, lastPositionFrom, positionFrom } from "../../rust/lists.ts";
import { type Aim, type One, ToPlace, aim, aimed, defined, oneOf } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { makeOnce } from "../../rust/threads.ts";
import {
  Vec,
  chunkByList,
  exactCopy,
  filled,
  madeTimes,
  mappedList,
  only,
  partitionPoint,
  pinned,
  reversePart,
  roomy,
  rotate,
  searchBy,
  sortPart,
  vecCopied,
  vecOf,
} from "../../rust/vec.ts";
import { Ordered, Relaxed, bitOf, catchUp, ch, int, letters, spin, subarray, swap, u64, wrapU64 } from "dough";
import {
  Bases,
  BuiltinTypeSymbols,
  COMPILER_DECLARATIONS_PATH,
  CodeFiles,
  CodeLoadContext,
  ConfigLocationKind,
  FILE_STAMP_IMMUTABLE,
  FileInInArena,
  INFERRED_TYPES_CONTAINING_FILE,
  JsonKind,
  JsxEmit,
  KEY_BLOB_LIBS,
  KEY_LENS_LIBS,
  ListKind,
  MAX_BACKGROUND_READERS,
  ModuleCell,
  ModuleDetection,
  ModuleKind,
  ModuleTrees,
  ParseOptions,
  Problem,
  Resolver,
  RootTables,
  ScriptTarget,
  Session,
  ShardedMapOfBytes,
  Spans,
  SymbolsBySymbol,
  TsConfigSourceFile,
  TypesQuestion,
  ValuesBySymbol,
  WordsBySymbol,
  ancestors,
  cloneConfigLocation,
  containsPath,
  displayedPath,
  fileExtensionIsOneOf,
  filePath,
  filesForgetWhatWent,
  filesModuleOptions,
  filesOrderCodeFiles,
  filesUsageOptions,
  formatByExtension,
  getBaseFileName,
  getDeclarationFileExtension,
  getLibFileName,
  hasTrailingDirectorySeparator,
  hasTsImplementationExtension,
  inside,
  isDeclarationFileName,
  isJavascript as resolveIsJavascript,
  isJavascriptFile,
  isJsxFileName,
  isListed_Sym,
  isPrepared,
  isRelative,
  isSamePath,
  join,
  jsonAsObject,
  jsonAsStr,
  jsonEq,
  jsonGet,
  keyWriterPlain_SymbolId,
  libName,
  libfallbacksGet,
  libsLen,
  listDeref,
  listIntoVec,
  makeOwnedIn,
  mapIn,
  mapIn_SymSymbolMap,
  matchedIncludeSpec,
  moduleKindIsNode,
  namesOfProgram,
  newProjectResolvers,
  nodeModulePathParts,
  parentDirectory,
  pathIsRelative,
  preparedLibrary,
  projectResolversResolverFor,
  rankingPlain_SymbolId,
  relativeFromFile,
  removeFileExtension,
  resolverOfGovernedModule,
  runWithCurrentHelpers,
  scriptTargetFmt,
  setIn,
  sharedSortBy,
  sharedSortByCachedKey,
  sharedSortByKey,
  sharedSortUnstable,
  sharedSortUnstable10,
  sharedSortUnstable2,
  sharedSortUnstable3,
  sharedSortUnstable8,
  sharedSortUnstableByKey,
  sharedSort_U8s,
  skipTrivia,
  skipTriviaBack,
  spansOfTopElements,
  spreadHash,
  supportedExtensions,
  toFileNameLowerCase,
  toPath,
  toPathIn,
  tracerIntoTraces,
  typescriptPath,
  visitorFile,
  windowOfFileIndex,
} from "../ahead.ts";
import { OfU64 } from "../ast/index.ts";
import { arenaBoxNewIn, transferArena } from "../bun-alloc/index.ts";
import { Step } from "../bun-core/current-work.ts";
import {
  contains,
  containsChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  split,
} from "../bun-core/string/immutable.ts";
import {
  atomEq,
  boolAndU32CmpOrd2,
  boxU8sHash,
  fileIdAndExprIdCmpOrd2,
  partsHashOne,
  reverseUsizeAndU32CmpOrd2,
  u32Cmp,
  u32Hash,
  u64AndU32CmpOrd2,
  usizeCmp,
  vecExprFlagsDefault,
} from "../common/answers.ts";
import {
  OfBuf,
  OfBytes4,
  OfFileIdAndExprId,
  OfU32 as ManualsOfU32,
  OfU32AndAtomAtom,
  OfU32AndResolutionMode,
  OfU644,
  type OfUsize,
} from "../common/manuals.ts";
import { ThrownBoxDynAny, ThrownU32 } from "../common/records.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { ownNext } from "../common/traits.ts";
import { vecFromIterIn2 } from "../model/alloc.ts";
import { type Cow, CowKind, OfCowU8s, cowDefault_739, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { BinaryHeap } from "../model/alloc/collections/binary-heap.ts";
import { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import { Iter as IterIter } from "../model/alloc/collections/vec-deque/iter.ts";
import { alloc, allocSliceCopy, allocSliceCopy2, allocSliceFillCopy } from "../model/alloc/mimalloc-arena.ts";
import { trimEndWith, trimStartWith } from "../model/bstr/ext-slice.ts";
import { workingOn } from "../model/core/current-work.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import {
  type Entry as HashbrownMapEntry,
  EntryKind as HashbrownMapEntryKind,
  HashMap as HashbrownMapHashMap,
  type Iter as HashbrownMapIter,
  type Values,
  entryOrInsertWith,
  intoIter,
} from "../model/hashbrown/map.ts";
import { hashSetContains, hashSetInsert } from "../model/hashbrown/set.ts";
import { threadPoolEachWhile } from "../model/index.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../model/rustc-hash.ts";
import {
  EntryKind as HashMapEntryKind,
  HashMap as HashMapHashMap,
  type IntoIter,
  IntoKeys,
  IntoValues,
} from "../model/std/collections/hash/map.ts";
import { HashSet } from "../model/std/collections/hash/set.ts";
import { threadPoolMaxThreads } from "../model/threading/thread-pool.ts";
import { Path } from "../paths/index.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import {
  ATOM_NONE,
  AtomInternerAsIntern,
  Interner,
  KNOWN_Array,
  KNOWN_default,
  KNOWN_undefined,
  KNOWN_unknown,
  OfU32 as AtomOfU32,
  ReadonlyArray,
  type SemaAtom,
  atomIsNone,
  atomIsSome,
  empty,
  export_equals,
  globalThis,
  prototype,
  sym_iterator,
  tslib,
} from "./atom.ts";
import { specifiersOfClosedModule } from "./bind/closed-module.ts";
import {
  BindSymbol,
  BoundInInArena,
  type Decl,
  DeclKind,
  OfBindDecl,
  ParentKind,
  SYMBOL_ID_NONE,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_ALIAS_EXCLUDES,
  SYM_FLAGS_ASSIGNMENT,
  SYM_FLAGS_BLOCK_SCOPED_VARIABLE,
  SYM_FLAGS_BLOCK_SCOPED_VARIABLE_EXCLUDES,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CLASS_EXCLUDES,
  SYM_FLAGS_CLASS_MEMBER,
  SYM_FLAGS_CONST,
  SYM_FLAGS_CONST_ENUM,
  SYM_FLAGS_CONST_ENUM_EXCLUDES,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_ENUM_MEMBER_EXCLUDES,
  SYM_FLAGS_EXPORT_ONLY,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_FUNCTION_EXCLUDES,
  SYM_FLAGS_FUNCTION_SCOPED_VARIABLE,
  SYM_FLAGS_FUNCTION_SCOPED_VARIABLE_EXCLUDES,
  SYM_FLAGS_GET_ACCESSOR,
  SYM_FLAGS_GET_ACCESSOR_EXCLUDES,
  SYM_FLAGS_INTERFACE,
  SYM_FLAGS_INTERFACE_EXCLUDES,
  SYM_FLAGS_MERGED,
  SYM_FLAGS_METHOD,
  SYM_FLAGS_METHOD_EXCLUDES,
  SYM_FLAGS_MODULE,
  SYM_FLAGS_MODULE_MEMBER,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_NAMESPACE_MODULE,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_PROPERTY_EXCLUDES,
  SYM_FLAGS_REGULAR_ENUM,
  SYM_FLAGS_REGULAR_ENUM_EXCLUDES,
  SYM_FLAGS_REPLACEABLE_BY_METHOD,
  SYM_FLAGS_SET_ACCESSOR,
  SYM_FLAGS_SET_ACCESSOR_EXCLUDES,
  SYM_FLAGS_TRANSIENT,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_ALIAS,
  SYM_FLAGS_TYPE_ALIAS_EXCLUDES,
  SYM_FLAGS_TYPE_PARAMETER,
  SYM_FLAGS_TYPE_PARAMETER_EXCLUDES,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VALUE_MODULE,
  SYM_FLAGS_VALUE_MODULE_EXCLUDES,
  SYM_FLAGS_VARIABLE,
  type ScopeId,
  type ScopeKind,
  ScopeKindTag,
  type SymFlags,
  type SymbolId,
  type Symbols,
  TABLE_ID_NONE,
  bind,
  getValueOfDecl,
  replacesValueDeclaration,
  scopeIdFrom,
  scopeIdIsSome,
  symbolIdCmp,
  symbolIdIsNone,
  symbolIdIsSome,
  symbolIdSome,
  tableIdIsSome,
} from "./bind/index.ts";
import {
  type SpellingSuggestion,
  SuggestionGlobalsKind,
  SuggestionLookup,
  filesSuggestedSymbolForNonexistentSymbol,
  isClose,
} from "./check/errors.ts";
import { COMPONENTS_EMPTY, Components, type ComponentsComponent } from "./components.ts";
import {
  type ClassId,
  type Diagnostic,
  EMPTY_SPAN,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  ExprTag,
  ExprsByKind,
  FLAGS_AMBIENT,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_TYPE_ONLY,
  FileKind,
  type FnId,
  IMPORT_META,
  type IdList,
  type Import,
  ImportEqualsTargetKind,
  LEFT_OUT,
  MEMBER_ID_NONE,
  type MemberId,
  type Module as SemaHirModule,
  type ModuleId,
  type ModuleName,
  ModuleNameKind,
  type PropKey,
  PropKeyKind,
  ReferenceKind,
  ResolutionMode,
  type Span,
  SpecifierKind,
  type SpecifierUse,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  TypeNodeKindTag,
  type TypeParamId,
  arenaFewFromIterIn,
  arenaFewMapGet,
  exprIdCmp,
  exprIdFrom,
  exprKindTag,
  expressionIsAlias,
  fileInClearCaches,
  fileInEmptyIn,
  fileInFreeLongLists,
  fileInHasParseOrGrammarDiagnostics,
  fileInIsInJsdoc,
  fileInOwnsItsLists,
  fileInShare,
  getNameOfExprKind,
  getValueOfExprKind,
  isParenthesized,
  namesBoundBy,
  propIdFrom,
  specifierKindIsCall,
  specifierKindIsDynamic,
  startOf,
  stmtIdFrom,
  typeNodeIdIsSome,
  typeParamIdFrom,
  varDeclIdFrom,
  withNameOfExprKind,
} from "./hir.ts";
import { fileInDeclaresBesideCode, fileInIsErasedStatement, fileInIsModuleFor, fileInOnlyDeclares } from "./hir/runtime-syntax.ts";
import type { Json } from "./json.ts";
import { AliasesInProgress } from "./program/aliases-in-progress.ts";
import { type CodeGraph, type CompiledModule, FileRole, fileRoleOfTree, filesIsCompiled } from "./program/code-graph.ts";
import type { LoadedCode } from "./program/code-imports.ts";
import type { CompileLoad } from "./program/code-load.ts";
import { ThrownU32AndMemberId, ThrownU32AndOptionSym } from "./records.ts";
import type { DiagAndArgs, DynHost, FileStamp, Options, PackageId, ResolvedModule, ScriptKind, SmallMemo } from "./resolve.ts";
import { resolverForCompile } from "./resolve/code.ts";
import { GET_OUTPUT_EXTENSION_CTS_ETC, GET_OUTPUT_EXTENSION_MTS_ETC, PARSE_FILE_MJS_ETC, PARSE_FILE_TABLE } from "./tables.ts";
import type { KeyWriter, Ranking, VisitorFile } from "./types.ts";
import type { List, UtilWindow } from "./util.ts";
import { lendHelpers } from "./util/helpers.ts";
import type { ConfigLocation } from "./verify.ts";
import { Condition } from "../threading/condition.ts";
import { GuardedBy, GuardedBy2 } from "../threading/guarded.ts";
import { hashAsciiLowercase } from "../wyhash/index.ts";
import type { T } from "../ast/lexer-tables.ts";

export abstract class EntityNameLookup {
  abstract getSymbol(a: Sym | null, b: u32): Sym | null;
  abstract resolveAlias(a: Sym): Sym | null;
}

const GET_OUTPUT_EXTENSION_TABLE: Lasting<Bytes[]> = [letters(".jsx"), letters(".tsx")];

const IMPLIED_NODE_FORMAT_FOR_EMIT_TABLE: Lasting<Bytes[]> = [letters(".ts"), letters(".tsx"), letters(".js"), letters(".jsx")];

class InTablesAliasResolverAsEntityNameLookup extends EntityNameLookup {
  constructor(readonly it: Gc<Ref<Pinned<AliasResolver>>>) {
    super();
  }

  getSymbol(a: Sym | null, b: u32): Sym | null {
    return inTablesGetSymbol<Pinned<AliasResolver>>(this.it, a, b, means);
  }

  resolveAlias(a: Sym): Sym | null {
    return inTablesResolveAlias<Pinned<AliasResolver>>(this.it, a);
  }
}

class InTablesAliasResolverAsSuggestionLookup extends SuggestionLookup {
  constructor(readonly it: Gc<Ref<Pinned<AliasResolver>>>) {
    super();
  }

  tryResolveAlias(a: Sym): u32 | null {
    return inTablesTryResolveAlias(this.it, a);
  }

  getSymbol(a: Sym | null, b: u32): Sym | null {
    return inTablesGetSymbol<Pinned<AliasResolver>>(this.it, a, b, means);
  }
}

class InTablesProgramLinkedAsEntityNameLookup extends EntityNameLookup {
  constructor(readonly it: Gc<Ref<Files>>) {
    super();
  }

  getSymbol(a: Sym | null, b: u32): Sym | null {
    return inTablesGetSymbol<Files>(this.it, a, b, means_ProgramLinked);
  }

  resolveAlias(a: Sym): Sym | null {
    return inTablesResolveAlias<Files>(this.it, a);
  }
}

const REFERENCES_IN_TABLE: Lasting<ReferenceKind[]> = [ReferenceKind.Path, ReferenceKind.Types, ReferenceKind.Lib];

function dropGuardedByOptionSessionMutexMutex(guardedBy: Pinned<GuardedBy2<Pinned<Session> | null>>): void {
  const unsynchronizedValue = guardedBy.unsynchronizedValue;
  if (unsynchronizedValue !== null) {
    if (unsynchronizedValue !== null) unsynchronizedValue.drop();
  }
}

function getParseOfParseSlot(parseSlot: ParseSlot): Parse {
  switch (parseSlot.kind) {
    case ParseSlotKind.Done:
      return parseSlot.parse;
    default:
      unreachable();
  }
}

function getPathOfParseSlot(parseSlot: ParseSlot): Bytes {
  switch (parseSlot.kind) {
    case ParseSlotKind.Done:
      return parseSlot.path;
    default:
      unreachable();
  }
}

function getSpecifiesEsmOfParseSlot(parseSlot: ParseSlot): boolean {
  switch (parseSlot.kind) {
    case ParseSlotKind.Done:
      return parseSlot.specifiesEsm;
    default:
      unreachable();
  }
}

function getValueOfParseSlot(parseSlots: ParseSlot): Pinned<Vec<[ToLoad, Cow<Bytes, Pinned<Buf>> | null]>> {
  switch (parseSlots.kind) {
    case ParseSlotKind.InProgress:
      return parseSlots.value;
    default:
      unreachable();
  }
}

export function usageImporter<T extends UsageImporter>(self: T): FileId | null {
  "use inline";
  if (typeof self === "number") return fileIdImporter(self);
  if (Array.isArray(self) && self.length === 2) return importer(self);
  unreachable();
}

export type UsageImporter = FileId | [FileId, ResolutionMode];

function resolveAliasLinks<T extends Resolve>(self: T, sym: Sym): AliasSymbolLinks {
  "use inline";
  if (self instanceof Files) return self.aliasLinksSym(sym);
  return self.aliasLinks(sym);
}

type Resolve = Files | AliasResolver;

function usageMode<T extends UsageMode>(self: T, files: Files): ResolutionMode {
  "use inline";
  if (typeof self === "number") return fileIdMode(self, files);
  if (Array.isArray(self) && self.length === 2) return mode(self, files);
  unreachable();
}

export type UsageMode = FileId | [FileId, ResolutionMode];

export function fileIdCmp(self: FileId, other: FileId): int {
  return orderOf(self, other);
}

export function fileIdHash(self: FileId, state: Pinned<FxHasher>): void {
  state.writeU32(self);
}

export type FileId = u32;

export function symCmp(self: Sym, other: Sym): int {
  "use inline";
  const cmp = fileIdCmp(self.file, other.file);
  if (cmp === 0) return symbolIdCmp(self.id, other.id);
  return cmp;
}

/** A symbol of the program. */
export class Sym implements Value {
  constructor(
    readonly file: FileId,
    readonly id: SymbolId,
  ) {}

  equals(sym: Sym): boolean {
    return this.file === sym.file && this.id === sym.id;
  }

  clone(): Sym {
    return this;
  }

  eq(other: Sym): boolean {
    return this.equals(other);
  }

  eq2(other: Sym): boolean {
    return this.equals(other);
  }

  nodeKeyFile(): FileId {
    return this.file;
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

  index(): u32 {
    return this.id;
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    u32Hash(this.file, state);
    u32Hash(this.id, state);
  }

  isLocal(): boolean {
    return false;
  }

  window(): UtilWindow {
    return windowOfFileIndex(this.file, this.id >>> 0);
  }

  visit<V extends { file(file: FileId): void }>(visitor: V): void {
    visitor.file(this.file);
  }

  visit_2<V extends VisitorFile>(visitor: V, plain: (keyWriter: V, value: SymbolId) => void): void {
    "use inline";
    visitorFile(visitor, this.file);
    plain(visitor, this.id);
  }

  cloneIn(): Sym {
    return this;
  }
}

/**
 * A symbol synthesized for an alias of a file, which no file declares (`SymbolFlagsTransient`):
 * the one `cloneTypeAsModuleType` creates for `import * as ns`, or `combineValueAndTypeSymbols`
 * for a name imported from `export = value`. It is stored in `bound.symbols` of the file of the
 * alias, after the binder's symbols.
 */
export class TransientSymbol implements Value {
  constructor(
    /** `exportTypeLinks.originatingImport` */
    readonly alias: SymbolId,
    readonly symbol: SymbolId,
    /** `exportTypeLinks.target`, or the type symbol. */
    readonly target: Sym,
    readonly isCombined: boolean,
  ) {}

  withSymbol(value: SymbolId): TransientSymbol {
    "use inline";
    return new TransientSymbol(this.alias, /* symbol */ value, this.target, this.isCombined);
  }
}

/** An alias that may need a transient symbol, found by `Files.transientCandidatesOf`. */
const enum TransientCandidateKind {
  /** The alias gets this symbol, which was built without resolving any alias. */
  Known,
  /** Some alias must be resolved first to decide if this one gets a symbol, and for which target. */
  Unresolved,
}
type TransientCandidate =
  | { readonly kind: TransientCandidateKind.Known; readonly first: TransientSymbol; readonly second: BindSymbol }
  | { readonly kind: TransientCandidateKind.Unresolved; readonly value: SymbolId };

function addTransientSymbols(trees: ModuleTrees, created: Pinned<Vec<[TransientSymbol, BindSymbol]>>): void {
  trees.bound.symbols.reserveExact(created.length);
  for (const item of created.all()) {
    let links = item[0];
    const symbol = item[1];
    links = links.withSymbol(trees.bound.symbols.len() >>> 0);
    trees.bound.symbols.push(symbol);
    trees.transientSymbols.push(links);
  }
}

/** Counts the identifier expressions in a file. */
function countIdentifiers(hir: Pinned<FileInInArena>): u32 {
  "use inline";
  const all = hir.exprs;
  let count = 0;
  for (const item of all) {
    if (exprKindTag(item.kind) !== ExprTag.Ident) continue;
    count++;
  }
  return count >>> 0;
}

/** Copies `list` into `arena`. An empty list allocates nothing. */
export function sliceIn<T_>(list: Lasting<T_[]>): Lasting<T_[]> {
  "use inline";
  if (list.length === 0) return [];
  return allocSliceCopy<T_>(list);
}

/** Copies `list` into `arena`. An empty list allocates nothing. */
export function sliceIn_U8(list: Bytes): Bytes {
  "use inline";
  if (list.length === 0) return OF_TEXT_TABLE;
  return allocSliceCopy2(list);
}

/**
 * Calls `work(index, module)` for every module, in parallel on the host's threads. `index` doesn't
 * count `null` entries.
 */
function eachModule(
  host: DynHost,
  modules: Lasting<(Pinned<ModuleWithTrees> | null)[]>,
  work: (a: usize, b: Pinned<ModuleWithTrees>) => void,
): void {
  const modules2 = pinned(new Vec<Pinned<GuardedBy2<Pinned<ModuleWithTrees>>>>());
  for (let i = 0; i < modules.length; i++) {
    const module = modules[i];
    if (module === null) continue;
    modules2.push(GuardedBy2.new(module));
  }
  host.parallel(modules2.length, at => {
    using made = modules2.room[at].lock();
    work(at, made.unsynchronizedValue);
    return;
  });
}

/** Like `Host.parallel` with one task per entry of `sizes`, but starts the largest tasks first so that none of them is left for the end. */
export function parallelLargestFirst(host: DynHost, sizes: Lasting<usize[]>, work: (a: usize) => void): void {
  const end = sizes.length;
  const order = pinned(new Vec<u32>());
  order.reserve(end);
  for (let item = 0; item < end; item++) order.push(item);
  sharedSortUnstableByKey<u32, [usize, u32]>(order.all(), given => [sizes[given], given], reverseUsizeAndU32CmpOrd2);
  const shares = Math.min(order.length, MOST_SHARES);
  host.parallel(shares, share => {
    for (let i = share; i < order.length; i += shares) {
      const task = order.room[i];
      work(task);
    }
  });
}

/** Up to this count `Host.parallel` hands out one index at a time. */
const MOST_SHARES: usize = 0x400;

/** Moves `list` into `arena` at its final size. */
function fewIn<T_>(list: Pinned<Vec<T_>>): Pinned<Vec<T_>> | null {
  "use inline";
  if (list.length === 0) return null;
  return arenaFewFromIterIn<T_>(vecOf(list.all()).all());
}

/** What any task may read of any file. It stays as it is when the `ModuleTrees` are freed. */
export class Module implements Value {
  constructor(
    /** `text`: `Path()`, which identifies the file. `pretty`: `FileName()`. */
    readonly path: Inline<Pinned<Path>>,
    public facts: Pinned<TreeFacts>,
    /**
     * `IsSourceFileDefaultLibrary`: one of TypeScript's own `lib.*.d.ts`, or the file that
     * `libReplacement` reads in its place.
     */
    readonly isLib: boolean,
    /**
     * The file that each specifier in this file resolves to, for each resolution mode it is used
     * with there (`getModeForUsageLocation`).
     */
    readonly imports: Inline<Pinned<HashbrownMapHashMap<[SemaAtom, ResolutionMode], FileId, typeof OfU32AndResolutionMode>>>,
    /**
     * The unresolved `/// <reference>`s: the position of the referenced name, and the diagnostic
     * code.
     */
    readonly missingReferences: Pinned<Vec<[u32, u32]>> | null,
    /** Under Node-style module resolution it is an ECMAScript module. */
    readonly isEsm: boolean,
    /**
     * Its file name or its package declares it an ECMAScript module, regardless of the module
     * resolution mode. In that case it is only queried for packages.
     */
    readonly specifiesEsm: boolean,
    /**
     * `GetImpliedNodeFormatForEmit`: the module format it is emitted as, if its file name or its
     * package determines that.
     */
    readonly impliedFormat: ResolutionMode,
    /**
     * `getModeForUsageLocation` for a plain `import` in it: the mode it is resolved in. The syntax
     * that is emitted for it is `Files.emitSyntaxOfImport`.
     */
    readonly defaultMode: ResolutionMode,
    /**
     * The `package.json` in `PackageJsonDirectory`, if it has no `PackageJsonType`. `NONE` otherwise. Also `NONE`
     * unless `module` is `node16` or `node18`, because nothing else reads it.
     */
    readonly packageJsonWithoutType: SemaAtom,
    /**
     * `GetNearestAncestorDirectoryWithPackageJson`: the directory of the `package.json` nearest to
     * the file. `NONE` if there isn't one.
     */
    readonly packageJsonDirectory: SemaAtom,
    /**
     * The specifiers that resolve to JavaScript without type declarations, with the resolution
     * mode in which they do.
     */
    readonly untypedImports: Pinned<Vec<[SemaAtom, ResolutionMode]>> | null,
    /**
     * For each of `untypedImports`: the file it resolves to, and `PackageId.Name` of the package
     * that file is in.
     */
    readonly untypedImportFiles: Pinned<Vec<[SemaAtom, SemaAtom | null]>> | null,
    /**
     * For `GetPackagesMap`: `PackageId.Name` of the resolutions of the file that have one, and
     * whether `Extension` is `.d.ts`.
     */
    readonly resolvedPackages: Pinned<Vec<[SemaAtom, boolean]>> | null,
    /**
     * `AlternateResult` for those of `untypedImports` that have one: the file with the types that
     * is found if the `exports` of the package are ignored.
     */
    readonly untypedImportAlternates: Pinned<Vec<[SemaAtom, ResolutionMode, SemaAtom]>> | null,
    /**
     * `GetResolutionDiagnostic`, `needJsx`: the specifiers that resolve to a `.tsx` or `.jsx` file
     * while `jsx` isn't set, with the mode they are resolved in and `ResolvedFileName`. The file
     * isn't added to the program because of them (6142).
     */
    readonly jsxImports: Pinned<Vec<[SemaAtom, ResolutionMode, SemaAtom]>> | null,
    /**
     * `GetResolutionDiagnostic`, `needResolveJsonModule`: the specifiers that resolve to a JSON
     * file without `resolveJsonModule`, with the mode they are resolved in and
     * `ResolvedFileName`. They resolve to no file (7042).
     */
    readonly jsonImports: Pinned<Vec<[SemaAtom, ResolutionMode, SemaAtom]>> | null,
    /**
     * `ResolvedUsingTsExtension`: the specifiers that resolve through a TypeScript extension
     * written in the specifier itself, with the mode they are resolved in.
     */
    readonly tsExtensionImports: Pinned<Vec<[SemaAtom, ResolutionMode]>> | null,
    /**
     * `GetResolutionDiagnostic`: the specifiers that resolve to a `.d.css.ts` file or the like
     * without `allowArbitraryExtensions`, with the mode they are resolved in. They resolve to no
     * file (6263).
     */
    readonly arbitraryExtensionImports: Pinned<Vec<[SemaAtom, ResolutionMode]>> | null,
    /** For each of `arbitraryExtensionImports`: `ResolvedFileName`. */
    readonly arbitraryExtensionFiles: Pinned<Vec<SemaAtom>> | null,
    /**
     * The relative specifiers without an extension, under Node-style module resolution, which
     * requires one for `import`; and `getSuggestedImportExtension`, if a candidate file exists.
     */
    readonly extensionlessImports: Pinned<Vec<[SemaAtom, Bytes | null]>> | null,
    /**
     * `ResolvedFileName` for the `imports` that resolve to a different file than the one in the
     * program: a duplicate of a package file (the program has the copy that's kept) or a source of
     * a referenced project (the program has its declaration file). Also for the `imports` whose
     * `ResolvedFileName` isn't normalized.
     */
    public redirectedImports: Pinned<Vec<[SemaAtom, ResolutionMode, SemaAtom]>> | null,
    /** The `imports` that resolve to a referenced project's declaration file, for which the source is loaded instead. */
    readonly projectReferenceImports: Pinned<Vec<[SemaAtom, ResolutionMode]>> | null,
    /**
     * The specifiers that resolve to a source of a referenced project whose declaration file
     * isn't in the program, with `OutputDts` and `ResolvedFileName`. They resolve to no file
     * (6305).
     */
    public unbuiltImports: Pinned<Vec<[SemaAtom, ResolutionMode, SemaAtom, SemaAtom]>> | null,
    /**
     * `outputFileToProjectReferenceSource`: a name of the source of a referenced project whose
     * task was redirected to it. `NONE`: the program has no task for its source.
     */
    public projectReferenceSource: SemaAtom,
    /**
     * `GetRedirectForResolution`: the options of the referenced project it belongs to, as a
     * source or as the declaration file that is read in place of one.
     */
    readonly redirectForResolution: Pinned<Options> | null,
    /** The files it refers to, in order of reference: `/// <reference>`s, then imports. */
    public edges: Lasting<FileId[]>,
    /**
     * `IsSourceFileFromExternalLibrary`: `lowestDepth > 0`, meaning every task for it was reached
     * through a step into a `node_modules`.
     */
    public isFromExternalLibrary: boolean,
    /**
     * No file refers to it, and it adds no globally visible declarations. So only the task that
     * checks it reads its HIR, which is freed at the end of that task (`Files.freeTree`), and
     * nothing that mentions one of its nodes is published.
     */
    public isLeaf: boolean,
    /**
     * Only in a build. No file refers to it either, but lowering any file can read its declarations
     * (`BuiltinTypeSymbols`). So it's no leaf, and its HIR is freed once every file is lowered.
     */
    public isReadByEveryTask: boolean,
    /**
     * It imports from a file or an ambient module with an `export .. from` whose check doesn't resolve it (2439, 2858).
     * Which names it imports is asked when that's checked: see `Checker.modulesIsImportedByName`.
     */
    public importsFromUnresolvedReexports: boolean,
    /** It adds no globally visible declarations, so it `isLeaf` if no file refers to it. */
    public addsNoGlobals: boolean,
    /**
     * True if only files that import this module can refer to its declarations. Neither the module nor any file whose
     * declarations can refer to it, directly or through other files, is a script or declares a global, an ambient module, a
     * module augmentation or a UMD global. A file that only loads its code at run time does not count.
     */
    public isClosed: boolean,
    /** True if it contains a conditional or a mapped type node. */
    readonly hasConditionalOrMappedType: boolean,
    /** Result of `countIdentifiers`, copied into `Files.sizes`. */
    readonly identifiers: u32,
    /** `FileRole.ofTree`. What follows is of a compile build: see `code_graph.rs`. */
    public role: FileRole,
    /** `Some`: code edges reach the file. */
    public compiled: Pinned<CompiledModule> | null,
    /** The files its import sites load at run time. */
    public codeEdges: Lasting<FileId[]>,
    /** False: only code edges reach it, and no import of a checked file sees it. */
    public isInTypesProgram: boolean,
    /** True: `CodeHost.loaderOfCodeInPlaceOfTypedFile` answers for it, so what it declares is what is expected of another file's code. */
    public runsOtherCode: boolean,
    /** True: it holds code that nothing in the program asks for, and is read for its types. No object of a class that it declares is ever made. */
    public holdsCodeThatNeverRuns: boolean,
  ) {}

  moved(): Module {
    return new Module(
      this.path.copy(),
      this.facts,
      this.isLib,
      this.imports.moved(),
      this.missingReferences,
      this.isEsm,
      this.specifiesEsm,
      this.impliedFormat,
      this.defaultMode,
      this.packageJsonWithoutType,
      this.packageJsonDirectory,
      this.untypedImports,
      this.untypedImportFiles,
      this.resolvedPackages,
      this.untypedImportAlternates,
      this.jsxImports,
      this.jsonImports,
      this.tsExtensionImports,
      this.arbitraryExtensionImports,
      this.arbitraryExtensionFiles,
      this.extensionlessImports,
      this.redirectedImports,
      this.projectReferenceImports,
      this.unbuiltImports,
      this.projectReferenceSource,
      this.redirectForResolution,
      this.edges,
      this.isFromExternalLibrary,
      this.isLeaf,
      this.isReadByEveryTask,
      this.importsFromUnresolvedReexports,
      this.addsNoGlobals,
      this.isClosed,
      this.hasConditionalOrMappedType,
      this.identifiers,
      this.role,
      this.compiled,
      this.codeEdges,
      this.isInTypesProgram,
      this.runsOtherCode,
      this.holdsCodeThatNeverRuns,
    );
  }

  /** True if its top-level declarations are local to it. */
  isModule(this: Pinned<Module>): boolean {
    return this.facts.hasModuleSyntax || this.facts.hasCommonjsIndicator;
  }
}

/** Copied from the `ModuleTrees`, for the tasks that ask about files whose trees they may not read. */
class TreeFacts implements Value {
  constructor(
    readonly kind: FileKind,
    public isJs: boolean,
    readonly sourceLen: u32,
    readonly checkDirective: boolean | null,
    readonly hasModuleSyntax: boolean,
    readonly hasCommonjsIndicator: boolean,
    readonly hasExportStars: boolean,
    /** The body has an `isReexportWithInvalidAttributes`. */
    readonly hasReexportsWithInvalidAttributes: boolean,
    /** The length of `Bound.classesOfPrivateNames`. */
    readonly privateNameClassCount: u32,
  ) {}

  static of(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): Pinned<TreeFacts> {
    const { kind: x, isJs: x2, sourceLen: x3 } = hir;
    const checkDirective: boolean | null = hir.checkDirective;
    const hasModuleSyntax = hir.hasModuleSyntax;
    const hasCommonjsIndicator = bound.commonjsIndicator !== null;
    const list = bound.exportStars;
    const hasExportStars = (list !== null ? list.all() : []).length !== 0;
    const importAttributes = hir.importAttributes;
    let hasReexportsWithInvalidAttributes: boolean = (importAttributes !== null ? importAttributes.all() : []).length !== 0;
    if (hasReexportsWithInvalidAttributes) {
      const range: [usize, usize] = hir.body.range();
      const all = hir.ids;
      const from = range[0];
      const to = range[1];
      hasReexportsWithInvalidAttributes = anyFrom(from, to, i => isReexportWithInvalidAttributes(hir, stmtIdFrom(all[i])));
    }
    const classesOfPrivateNames = bound.classesOfPrivateNames;
    return new TreeFacts(
      /* kind */ x,
      /* isJs */ x2,
      /* sourceLen */ x3,
      checkDirective,
      hasModuleSyntax,
      hasCommonjsIndicator,
      hasExportStars,
      hasReexportsWithInvalidAttributes,
      /* privateNameClassCount */ (classesOfPrivateNames !== null ? classesOfPrivateNames.all() : []).length,
    );
  }
}

/** The trees lie beside the `Module`, so that a `&Module` does not lead to them. */
export class ModuleWithTrees implements Value {
  constructor(
    readonly module: Inline<Pinned<Module>>,
    public trees: ModuleTrees,
  ) {}

  setTrees(this: Pinned<ModuleWithTrees>, hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): void {
    "use inline";
    this.module.facts = TreeFacts.of(hir, bound);
    const trees = this.trees;
    trees.hir.become(hir);
    trees.bound.become(bound);
  }
}

/** `export .. from "a" with { type: 1 }`: an attribute isn't a string literal (2858). */
function isReexportWithInvalidAttributes(hir: Pinned<FileInInArena>, s: StmtId): boolean {
  const kind = hir.stmts[s].kind;
  const isReexport: boolean =
    kind.kind === StmtKindTag.ExportNamed
      ? atomIsSome(hir.exports[kind.value].spec)
      : kind.kind === StmtKindTag.ExportStar
        ? atomIsSome(kind.spec)
        : false;
  if (!isReexport) return false;
  const within = hir.stmts[s].loc;
  // A template without substitutions is a `String` too.
  const list = hir.importAttributes;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  const found: [u32, u32] | null =
    all.find(item => {
      const x = item[0];
      return x >= within.pos && x < within.end;
    }) ?? null;
  const attributes = found;
  if (attributes === null) return false;
  const object = attributes[1];
  const kind2 = hir.exprs[object].kind as ExprKind;
  if (kind2.kind === ExprKindTag.Object) {
    const attributes = kind2.value;
    const from = attributes.start;
    const end = (attributes.start + attributes.len) >>> 0;
    let holds: boolean = false;
    for (let i = from; i < end; i++) {
      const value = hir.props[propIdFrom(i)].value;
      let holds2: boolean = (hir.exprs[value].kind as ExprKind).kind === ExprKindTag.String && !isParenthesized(hir, value);
      if (holds2) {
        const all = cowDeref_U8s(hir.text);
        const at = hir.exprs[value].pos;
        holds2 = !(at < all.length && all[at] === ch("`"));
      }
      if (!holds2) {
        holds = true;
        break;
      }
    }
    return holds;
  }
  return false;
}

/** The files of a directory come before the files of the directories in it. */
function compareAsListed(left: Bytes, right: Bytes): int {
  const iterator = split(left, letters("/"));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(next);
  let allLeft = all.all();
  const iterator2 = split(right, letters("/"));
  const vec = pinned(new Vec<Bytes>());
  for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) vec.push(next);
  let vecRight = vec.all();
  for (;;) {
    const left = allLeft;
    if (left.length > 0) allLeft = subarray(left, 1);
    const leftName = left.length > 0 ? left[0] : null;
    const left2 = vecRight;
    if (left2.length > 0) vecRight = subarray(left2, 1);
    if (!(leftName !== null && left2.length > 0)) return 0;
    const rightName = left2[0];
    const leftIsDirectory = allLeft.length > 0;
    const rightIsDirectory = vecRight.length > 0;
    if (!isSame(leftName, rightName) || !leftIsDirectory || !rightIsDirectory) {
      const order = bitOf(leftIsDirectory) - bitOf(rightIsDirectory);
      return order !== 0 ? order : orderOfBytes(leftName, rightName);
    }
  }
}

/** A build reads a file that it does not compile only if a file that it reads refers to it, and a project's `tsconfig.json` includes tests, scripts and other programs. */
const enum BindTime {
  Now,
  /** Only `specifiersOfClosedModule` can wait. */
  WhenReached,
  /** The text is `Host.readPartSeenByEveryFile`. The rest waits. */
  PartNow,
}

function bindTimeOfTypesFile(isBuild: boolean): BindTime {
  "use inline";
  if (isBuild) return BindTime.WhenReached;
  return BindTime.Now;
}

function isReadInPart(host: DynHost, isBuild: boolean, path: Bytes): boolean {
  return isBuild && host.isSeenInPart(path);
}

/** The text of a file that no code loads. */
function readTypesFile(host: DynHost, isPart: boolean, path: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (isPart) return host.readPartSeenByEveryFile(path);
  return host.readSource(path);
}

/**
 * Held while tasks on the I/O threads and tasks on the host's threads wait for each other. Both
 * pools are bounded and process-wide. With two loads in flight, one load's readers could fill one
 * pool and the other load's processors the other pool, and then each would wait for tasks that
 * never start. Everything else that runs on the pools finishes without waiting.
 */
export const WAITS_ACROSS_POOLS: Pinned<GuardedBy2<true>> = GuardedBy2.new<true>(true);

/** What the statements at the top level of a TypeScript file declare that `bun run` drops. */
function findErasedDeclarations(hir: Pinned<FileInInArena>): HashSet<Decl, typeof OfBindDecl> {
  const found = pinned(HashSet.default2<Decl, typeof OfBindDecl>(OfBindDecl));
  const names = pinned(new Vec<[u32, u32]>());
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    if (!fileInIsErasedStatement(hir, statement)) continue;
    const kind = hir.stmts[statement].kind;
    switch (kind.kind) {
      case StmtKindTag.Interface:
        found.insert({ kind: DeclKind.Interface, value: kind.value });
        break;
      case StmtKindTag.TypeAlias:
        found.insert({ kind: DeclKind.Alias, value: kind.value });
        break;
      case StmtKindTag.Fn:
        found.insert({ kind: DeclKind.Fn, value: kind.value });
        break;
      case StmtKindTag.Class:
        found.insert({ kind: DeclKind.Class, value: kind.value });
        break;
      case StmtKindTag.Enum:
        found.insert({ kind: DeclKind.Enum, value: kind.value });
        break;
      case StmtKindTag.Module:
        found.insert({ kind: DeclKind.Module, value: kind.value });
        break;
      case StmtKindTag.Var: {
        const declarations = kind.value;
        const fromStart = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        for (let i2 = fromStart; i2 < end; i2++) {
          const declaration = varDeclIdFrom(i2);
          namesBoundBy(hir, hir.varDecls[declaration].pat, names);
        }
        for (const item of names.drainFrom(0)) {
          const value: Decl = { kind: DeclKind.Var, value: item[1] };
          found.insert(value);
        }
        break;
      }
    }
  }
  return found.moved();
}

/** Returns the stub that replaces a file's HIR when it's freed. The text is retained for the report. */
function stubOf(hir: Pinned<FileInInArena>): Pinned<FileInInArena> {
  const old = hir.text;
  hir.text = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
  const base = fileInEmptyIn(hir.lazy.session);
  const { kind, isJs, sourceLen, hasModuleSyntax, isForcedModule, isScriptForProject, hasErrors, ranOutOfStack } = hir;
  const hasParseDiagnostics = hir.hasParseDiagnostics || fileInHasParseOrGrammarDiagnostics(hir);
  return new FileInInArena(
    base.exprs,
    base.stmts,
    base.types,
    base.fns,
    base.members,
    kind,
    isJs,
    base.isFlow,
    base.checkDirective,
    isForcedModule,
    isScriptForProject,
    base.isScriptWithCode,
    base.runsBesideLoader,
    base.unknownImportsOfTexts,
    base.importedRequires,
    base.placesOfImportedRequires,
    base.importedConstants,
    base.textsOfDataFiles,
    base.importedFileChangers,
    base.textsOfOtherFiles,
    base.exportsThatOthersTouch,
    base.textsWrittenByLoader,
    base.functionsWrittenByLoader,
    base.replacedEvaluations,
    base.knownEvaluations,
    base.settledEvals,
    base.copiedFactories,
    hasModuleSyntax,
    hasErrors,
    ranOutOfStack,
    base.decorators,
    base.legacyDecorators,
    base.mayBindAParameterTwice,
    base.rareSyntax,
    base.diagnostics,
    hasParseDiagnostics,
    base.syntaxErrors,
    base.errorPos,
    sourceLen,
    /* text */ old,
    base.body,
    base.references,
    base.commentDirectives,
    base.ignoreComments,
    base.comments,
    base.mentioned,
    base.withBodies,
    base.detachedSemicolons,
    base.bodyStarts,
    base.afterSkipped,
    base.modifiersOfParams,
    base.modifiersOfStmts,
    base.modifiersOfProps,
    base.unclosedLiterals,
    base.strayDecorators,
    base.specifierUses,
    base.deferredImportCalls,
    base.importCallTypeArgs,
    base.importAttributes,
    base.specifierExpressions,
    base.exportsFromExpressions,
    base.parens,
    base.nonNullEnds,
    base.farNames,
    base.taggedTemplates,
    base.jsxExpressions,
    base.jsxPragmas.copy(),
    base.jsdocComments,
    base.jsdocAsterisks,
    base.jsdocHosts,
    base.jsdocTypes,
    base.jsdocModifiers,
    base.jsdocMemberComments,
    base.jsdocParamErrors,
    base.functionsWithParamTags,
    base.unmatchedAugmentsTags,
    base.ids,
    base.numbers,
    base.pats,
    base.patProps,
    base.patElems,
    base.params,
    base.typeParams,
    base.classes,
    base.interfaces,
    base.aliases,
    base.enums,
    base.enumMembers,
    base.modules,
    base.props,
    base.varDecls,
    base.calls,
    base.cases,
    base.jsx,
    base.imports,
    base.importSpecs,
    base.importEquals,
    base.exports,
    base.exportSpecs,
    base.tupleElems,
    base.mapped,
    base.modifiers,
    base.names,
    base.bases.slice(),
    base.lazy.moved(),
    base.keywordIdentifierPositions,
    base.exprFlags,
    base.templateParts,
    base.templatePartStarts,
    base.jsxAttributeTexts,
    base.exportStarAttributes,
    base.bigintNames,
    base.isStrict,
    base.isStrictBySyntax,
  );
}

/** `ast.SymbolTable`. Iteration is in insertion order, which is the same in every run. */
export class SymbolMap implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<[SemaAtom, Sym]>>>,
    /** The index of a name in `entries`. */
    readonly indexByName: Inline<Pinned<HashbrownMapHashMap<SemaAtom, u32, typeof AtomOfU32>>>,
  ) {}

  moved(): SymbolMap {
    return new SymbolMap(this.entries.moved(), this.indexByName.moved());
  }

  become(this: Pinned<SymbolMap>, other: SymbolMap): void {
    this.entries.become(other.entries);
    this.indexByName.become(other.indexByName);
  }

  swapWith(this: Pinned<SymbolMap>, other: Pinned<SymbolMap>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  /** Only the thread that owns `arena` may add to it. */
  static newIn(): SymbolMap {
    "use inline";
    return new SymbolMap(new Vec<[u32, Sym]>(), mapIn(AtomOfU32));
  }

  /** Allocates once, using the size hint of `symbols`. */
  static fromIterIn(symbols: Pinned<Vec<[SemaAtom, Sym]>>): SymbolMap {
    const all = symbols.all();
    const count = all.length;
    const table = pinned(new SymbolMap(roomy<[u32, Sym]>(count), HashbrownMapHashMap.withCapacityAndHasherIn(count, AtomOfU32)));
    for (const [name, symbol] of all) table.put(name, symbol);
    return table.moved();
  }

  static fromExportsInTable(exports: Pinned<Exports>): SymbolMap {
    const count = exports.own.length + exports.merged.length;
    const table = pinned(new SymbolMap(roomy<[u32, Sym]>(count), HashbrownMapHashMap.withCapacityAndHasherIn(count, AtomOfU32)));
    const file = exports.file;
    const left = exports.own;
    for (const [name, id] of left) table.put(name, new Sym(file, id));
    const exportsLeft = exports.merged;
    for (const [name, symbol] of exportsLeft) table.put(name, symbol);
    return table.moved();
  }

  get(this: Pinned<SymbolMap>, name: SemaAtom): Sym | null {
    const entryIndex = this.indexByName.get_2(name);
    if (entryIndex === null) return null;
    return this.entries.room[entryIndex][1];
  }

  containsKey(this: Pinned<SymbolMap>, name: SemaAtom): boolean {
    return this.indexByName.containsKey(name);
  }

  insert(this: Pinned<SymbolMap>, name: SemaAtom, symbol: Sym): void {
    this.put(name, symbol);
  }

  put(this: Pinned<SymbolMap>, name: SemaAtom, symbol: Sym): void {
    const entry = this.indexByName.entry(name);
    if (entry.kind === HashbrownMapEntryKind.Occupied) {
      const place = entry.value;
      const entryIndex = place.get();
      this.entries.room[entryIndex] = [this.entries.room[entryIndex][0], symbol];
      return;
    }
    const place = entry.value;
    place.map.add(place.hash, place.key, this.entries.length);
    this.entries.push([name, symbol]);
  }

  findOrInsert(this: Pinned<SymbolMap>, name: SemaAtom, symbol: Sym): [usize, Sym | null] {
    const entry = this.indexByName.entry(name);
    if (entry.kind === HashbrownMapEntryKind.Occupied) {
      const place = entry.value;
      const entryIndex = place.get();
      return [entryIndex, this.entries.room[entryIndex][1]];
    }
    const place = entry.value;
    const entryIndex = this.entries.length;
    place.map.add(place.hash, place.key, entryIndex);
    this.entries.push([name, symbol]);
    return [entryIndex, null];
  }

  reserve(this: Pinned<SymbolMap>, additional: usize): void {
    this.entries.reserve(additional);
  }

  /**
   * `extendExportSymbols` without a lookup table: adds the entries of `source` whose names are
   * not in the table, but for `default`, which no `export *` passes on.
   */
  extendWithMissing(this: Pinned<SymbolMap>, source: Pinned<SymbolMap>): void {
    if (source.entries.length === 0) return;
    this.reserve(source.entries.length);
    const all = source.entries.all();
    for (const [name, symbol] of all) {
      if (name === KNOWN_default) continue;
      const entry = this.indexByName.entry(name);
      if (entry.kind === HashbrownMapEntryKind.Vacant) {
        const place = entry.value;
        place.map.add(place.hash, place.key, this.entries.length);
        this.entries.push([name, symbol]);
      }
    }
  }
}

/** A name in `Files.globals`. */
export class GlobalName implements Value {
  constructor(
    readonly name: Bytes,
    readonly isValue: boolean,
    /** A type or a namespace. */
    readonly isType: boolean,
    /**
     * A `var` or a `let` declares it in one of the project's own files. Libraries and packages
     * write `declare var` for nearly everything, so there it means nothing.
     */
    readonly isWritable: boolean,
  ) {}
}

/** A table that `NameResolver.Resolve` searches. */
export const enum SymbolTableKind {
  /** `location.Locals()` */
  Locals,
  /** `symbol.Exports` */
  Exports,
  Globals,
}
export type SymbolTable =
  | { readonly kind: SymbolTableKind.Locals; readonly first: FileId; readonly second: ScopeId }
  | { readonly kind: SymbolTableKind.Exports; readonly value: Sym }
  | { readonly kind: SymbolTableKind.Globals };

/** `filesByPath` */
class ByPath implements Value {
  constructor(
    /** By `Path.text`. */
    readonly files: Inline<Pinned<HashbrownMapHashMap<Bytes, FileId, typeof OfBytes4>>>,
    readonly isCaseSensitive: boolean,
  ) {}

  moved(): ByPath {
    return new ByPath(this.files.moved(), this.isCaseSensitive);
  }

  /** The file with this name, in any spelling that the file system treats as the same. */
  get(this: Pinned<ByPath>, fileName: Bytes): FileId | null {
    if (this.isCaseSensitive) return this.files.get_2(fileName);
    using buffer = pinned(pathBufferPoolGet());
    const path = toPathIn(fileName, false, buffer.buf);
    return this.files.get_2(cowDeref_U8s(path));
  }

  contains(this: Pinned<ByPath>, fileName: Bytes): boolean {
    return this.get(fileName) !== null;
  }
}

/** Used instead of a file of the program for a related location in the configuration file. */
export const IN_CONFIGURATION: FileId = 0xffffffff - 1;

export class Files {
  constructor(
    readonly modules: Inline<Pinned<Records<ModuleCell>>>,
    readonly options: Pinned<Options>,
    readonly globals: Inline<Pinned<SymbolMap>>,
    /**
     * `moduleSymbolLinks` of the modules whose exports `getExportsOfModule` resolved during the
     * symbol merge, for an alias that `mergeSymbol` resolved. `resolvedExports` is a copy of the
     * tables at that point: a name that a later augmentation adds to the module isn't in it, and
     * is 2305 for an import. At the end of the merge they move to `Memo.moduleLinks`.
     */
    readonly moduleLinksAtMerge: Inline<
      Pinned<GuardedBy<Pinned<Vec<[Sym, Pinned<ModuleSymbolLinks>]>>, Vec<[Sym, Pinned<ModuleSymbolLinks>]>>>
    >,
    readonly memo: Inline<Pinned<Memo>>,
    /** The components of the import graph, which is the `edges` and `imports` of every file in `order`. */
    public components: Components,
    /** `CommonSourceDirectory` without its trailing `/`, if an output path depends on it. */
    readonly commonSourceDirectory: Bytes | null,
    /**
     * Indexes into `ambientPatterns`, bucketed by the last byte of the text after the `*`. Bucket 256 is for patterns
     * that end with the `*`. A specifier ending in byte `b` can only match patterns in buckets `b` and 256. Empty
     * until all patterns are known.
     */
    public ambientPatternsByEnd: Lasting<Lasting<u32[]>[]>,
    /** The modules of `moduleLinksAtMerge`. */
    public modulesResolvedAtMerge: Lasting<Sym[]>,
    /**
     * The modules with one of `ModuleSymbolLinks.exportCollisions` in another file. Filled by
     * `link`.
     */
    public modulesWithNestedExportCollisions: Lasting<Sym[]>,
    public aliasesFromNestedExportCollisions: Lasting<[Sym, FileId][]>,
    /** Sorted by file and identifier. The runs for one identifier are in the order they began. Filled by `link`. */
    public failedLookups: Lasting<FailedLookup[]>,
    /**
     * The file order in which declarations of one symbol in several files are considered: it
     * determines the order of overloads.
     */
    public order: Lasting<FileId[]>,
    /** The index of each file in `order`, indexed by `FileId`. */
    public ranks: Lasting<u32[]>,
    /** `globalType` of every name below `known::sym_iterator`, indexed by atom number. */
    public globalTypes: Lasting<GlobalType[]>,
    /** Errors in what the options refer to, not attributable to any file. */
    readonly programErrors: Lasting<Problem[]>,
    /**
     * `GetIncludeProcessorDiagnostics`: errors about the inclusion of a file in the program,
     * reported at the reference in another file. Each has that file and the span.
     */
    readonly includeErrors: Lasting<[FileId, u32, u32, Pinned<Problem>][]>,
    /**
     * `DirectoriesByRealpath`: each directory that is known to be a symlink target, with a symlink
     * to it, in order. The `package.json` of each is in `packageJsons` under the path of the
     * symlink.
     */
    public linkedDirectories: Lasting<[Bytes, Bytes][]>,
    /**
     * (identifier expressions, type nodes) of each file, indexed by `FileId`. Used to estimate how much a file costs
     * to check.
     */
    readonly sizes: Lasting<[u32, u32][]>,
    /** The `traceResolution` log, in order. */
    public resolutionTrace: Lasting<DiagAndArgs[]>,
    /** The fields of `Included` that come from `load`, saved for `explainFiles`. */
    readonly starts: Lasting<FileId[]>,
    readonly rootOfStart: Lasting<u32[]>,
    readonly rootFileNames: Lasting<Pinned<Buf>[]>,
    /**
     * `redirectFilesByPath`, in the order `collectFiles` reaches them: the name of a copy of a
     * package file, and the copy that's in the program.
     */
    readonly packageCopies: Lasting<[Bytes, FileId][]>,
    /** `Included.explainedInDiagnostics` for the errors that `load` produced. */
    readonly explainedInDiagnostics: Lasting<Pinned<Buf>[]>,
    /**
     * `globalThisSymbol`: a module symbol that no file declares, which is in `globals` and whose
     * `Exports` are `globals`. A symbol of the first file.
     */
    public globalThisSymbol: Sym,
    /**
     * `undefinedSymbol`: a property symbol that no file declares. It is in `globals` unless a file
     * declares the name there.
     */
    public undefinedSymbol: Sym,
    /** `unknownSymbol`: the target of an alias that can't be resolved. It isn't in any table. */
    public unknownSymbol: Sym,
    /**
     * `prototypeSymbol` of `bindClassLikeDeclaration`: the property `symbol.Exports["prototype"]`
     * of a class, which has no declaration.
     * Shared by all classes.
     */
    public prototypeSymbol: Sym,
    readonly libsEnd: usize,
    readonly rootsEnd: usize,
    /** `aliasSymbolLinks`. Filled by `link`. */
    readonly aliasSymbolLinks: Inline<Pinned<ValuesBySymbol<AliasSymbolLinks>>>,
    /** For `moduleLinks` of a symbol that isn't a module. */
    readonly noModuleLinks: Inline<Pinned<ModuleSymbolLinks>>,
    readonly atoms: Pinned<Interner>,
    readonly ambientModules: Inline<Pinned<HashbrownMapHashMap<SemaAtom, Sym, typeof AtomOfU32>>>,
    /**
     * `patternAmbientModuleAugmentations`: keyed by the declared name, the symbol that `declare
     * module "a.svg"` in a module creates from `declare module "*.svg"`.
     */
    readonly patternAugmentations: Inline<Pinned<HashbrownMapHashMap<SemaAtom, Sym, typeof AtomOfU32>>>,
    /** `mergedSymbols` */
    readonly mergedSymbols: Inline<Pinned<HashbrownMapHashMap<Sym, Sym, typeof OfSym>>>,
    /**
     * `symbol.Declarations` of a transient symbol: the binder symbols that hold them, in merge
     * order.
     */
    readonly mergedParts: Inline<Pinned<HashbrownMapHashMap<Sym, Pinned<Vec<Sym>>, typeof OfSym>>>,
    /**
     * The exports of a module or a namespace that couldn't merge with the export of the same name
     * in another declaration.
     */
    readonly rejectedExports: Inline<Pinned<HashbrownMapHashMap<Sym, true, typeof OfSym>>>,
    /** `symbol.Exports` of a transient symbol. */
    readonly mergedExports: Inline<Pinned<HashbrownMapHashMap<Sym, Pinned<SymbolMap>, typeof OfSym, Records<SymbolMap>>>>,
    /** `symbol.Members` of a transient symbol. */
    readonly mergedMembers: Inline<Pinned<HashbrownMapHashMap<Sym, Pinned<SymbolMap>, typeof OfSym, Records<SymbolMap>>>>,
    /** The files that declare one of `rejectedMerges`. Filled by `link`. */
    readonly filesWithRejectedMerges: Inline<Pinned<HashbrownMapHashMap<FileId, true, typeof OfFileId>>>,
    /**
     * `symbol.Parent` of a transient symbol, where `mergeSymbolTable` has set it to a symbol of
     * another file.
     */
    readonly parentsInOtherFiles: Inline<Pinned<HashbrownMapHashMap<Sym, Sym, typeof OfSym>>>,
    /**
     * The `package.json` of each `node_modules` package that contains a file of the program, and
     * the one in `Module.packageJsonDirectory` of each file, keyed by its directory.
     * Declaration files and messages need module specifiers from their `exports` and `imports`.
     */
    readonly packageJsons: Inline<Pinned<HashbrownMapHashMap<Bytes, Json, typeof OfBytes4>>>,
    /**
     * `redirectTargetsMap`: the paths of the duplicates of a package file, for which that file is
     * in the program, in order.
     */
    readonly redirectTargets: Inline<Pinned<HashbrownMapHashMap<FileId, Lasting<Bytes[]>, typeof OfFileId>>>,
    /** `declare module "*.svg"` */
    readonly ambientPatterns: Inline<Pinned<Vec<[Bytes, Bytes, Sym]>>>,
    /** Only used during the symbol merge: see `redirectNameTo`. */
    readonly placeholders: Inline<Pinned<Vec<[Sym, SymbolId]>>>,
    /**
     * Only used during the symbol merge: the `exportSymbol` of each local symbol that was cloned, with the local
     * symbol. The clone has none (`cloneSymbol`), so the identifiers in the file are the clone.
     */
    readonly clonedLocals: Inline<Pinned<Vec<[Sym, SymbolId]>>>,
    readonly rejectedMerges: Inline<Pinned<Vec<RejectedMerge>>>,
    /**
     * `mergeModuleAugmentation`: the symbols of the augmentations whose module resolved to a
     * non-module entity at the time (2671).
     */
    readonly augmentationsOfNonModules: Inline<Pinned<Vec<Sym>>>,
    /**
     * The aliases `resolveAlias` found to be circular (2303) while `mergeSymbol` resolved the target of a merge. Their
     * links stay the same, even if the merge breaks the cycle.
     */
    readonly circularAtMerge: Inline<Pinned<Vec<[Sym, AliasSymbolLinks]>>>,
    /** The collisions found by `mergeModuleAugmentation`, which collects the exports of the module before the merge. */
    readonly exportCollisionsAtMerge: Inline<Pinned<Vec<ExportCollision>>>,
    /**
     * The aliases that `mergeSymbol` resolved so that it could merge into their target, with the
     * links they got then. `aliasTarget` has since become a part of a merged symbol
     * (`cloneSymbol`), and `resolveAlias` doesn't call `getMergedSymbol`.
     */
    readonly resolvedAtMerge: Inline<Pinned<Vec<[Sym, AliasSymbolLinks]>>>,
    readonly session: Pinned<Session>,
    readonly byPath: Inline<Pinned<ByPath>>,
    /** `CodeGraph.EMPTY` unless it is a compile build. */
    readonly codeGraph: Inline<Pinned<CodeGraph>>,
    /** `UseCaseSensitiveFileNames` */
    readonly isCaseSensitive: boolean,
    /** `moduleLinksAtMerge` is being filled. */
    public recordsModuleLinks: boolean,
    /** Some file contains `export type * from`. */
    public hasTypeOnlyStars: boolean,
    /** `link` has run: every table is filled, and nothing is mutated from here on. */
    public isLinked: boolean,
    /** The symbol merge is done: symbols no longer change. */
    public isMerged: boolean,
    /** Some alias has a `combinedSymbol`. */
    public hasSymbolsToCombine: boolean,
    /**
     * The global `Array` or `ReadonlyArray` declares a member whose name begins with a digit. Only
     * then can `T[][0]` be anything but `T`.
     */
    public arraysHaveNumericMembers: boolean,
    /** `noteTypesThatProgramLeadsTo` */
    public leadsToBunTypes: boolean,
  ) {}

  arena(): void {
    "use inline";
  }

  aliasLinksSym(sym: Sym): AliasSymbolLinks {
    const links = this.aliasSymbolLinks.get(sym);
    if (links !== null) return links;
    return AliasSymbolLinks.default();
  }

  resolveResolveAliasAs(sym: Sym, meaning: SymFlags): Sym | null {
    for (let i = 0; i < 32; i++) {
      const flags = this.flags(sym);
      if ((flags & meaning) !== 0 || (flags & SYM_FLAGS_ALIAS) === 0) return sym;
      const next = this.aliasLinksSym(sym).aliasTarget;
      if (next === null) return null;
      if (next.equals(sym)) return null;
      sym = next;
    }
    return null;
  }

  symbolFlagsOfAlias(sym: Sym): SymFlags {
    return symbolFlagsEx_ProgramLinked(this, sym, false, false);
  }

  withModuleLinks<R>(module: Sym, read: (a: Pinned<ModuleSymbolLinks>) => R): R {
    return read(this.moduleLinks(module));
  }

  /**
   * Loads `roots` and every file reachable from them. The HIR and the side tables of a file are
   * in the arena of the thread that loads it.
   *
   * `run`: the request's `Run`, if the request has more programs than this one.
   */
  static load(
    session: Pinned<Session>,
    run: Pinned<Run> | null,
    host: DynHost,
    options: Pinned<Options>,
    roots: Lasting<Pinned<Buf>[]>,
    filesAreFound: (a: usize) => void,
  ): Files {
    "use inline";
    const roots2: RootFileNames = { kind: RootFileNamesKind.Listed, value: roots };
    return Files.loadWith(session, run, host, options, roots2, filesAreFound, null);
  }

  /** `load`. `compile`: of a compile build, which also loads the files that run. See `code_load.rs`. */
  static loadWith(
    session: Pinned<Session>,
    run: Pinned<Run> | null,
    host: DynHost,
    options: Pinned<Options>,
    roots: RootFileNames,
    filesAreFound: (a: usize) => void,
    compile: CompileLoad | null,
  ): Files {
    const codeHost = compile !== null ? compile.host : null;
    const spawnBackgroundReaders = (paths: Pinned<Vec<Pinned<Buf>>>): void => {
      if (codeHost === null) return;
      const threads = Math.min(paths.length, MAX_BACKGROUND_READERS);
      const paths2 = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(paths);
      for (let i = 0; i < threads; i++) {
        block: {
          for (;;) {
            const made = paths2.lock();
            let path: Pinned<Buf> | null;
            try {
              path = made.unsynchronizedValue.length > 0 ? made.unsynchronizedValue.pop() : null;
            } finally {
              made.drop();
            }
            if (path === null) break block;
            codeHost.readInBackground(path.bytes());
          }
        }
      }
    };
    return Files.loadInScope(session, run, host, options, roots, filesAreFound, compile, spawnBackgroundReaders);
  }

  static loadInScope(
    session: Pinned<Session>,
    run: Pinned<Run> | null,
    host: DynHost,
    options: Pinned<Options>,
    rootFileNames: RootFileNames,
    filesAreFound: (a: usize) => void,
    compile: CompileLoad | null,
    spawnBackgroundReaders: (a: Pinned<Vec<Pinned<Buf>>>) => void,
  ): Files {
    const steps = pinned(LoggedSteps.begin<DynHost>(host));
    // Nothing ever drops `Files`.
    const options2 = options;
    const atoms = compile !== null ? compile.inputs.atoms : compile === null && run !== null ? run.atoms : namesOfProgram(session, options);
    // Owns the paths that are only needed until every file is found. They're freed together below, before the first
    // file is checked. In `session` they would stay allocated until the end.
    const resolving = pinned(Session.new());
    let resolvingLives = true;
    try {
      const resolver =
        compile !== null
          ? pinned(resolverForCompile(resolving, compile.host, options2, compile.inputs.code))
          : pinned(Resolver.new(resolving, host, options2));
      const build: Pinned<CodeLoadContext> | null = compile !== null ? CodeLoadContext.new(session, resolver, options2, compile) : null;
      const isCaseSensitive = host.isCaseSensitive();
      const numbers = pinned(new FileNumbers(new ByPath(mapIn(OfBytes4), isCaseSensitive), HashMapHashMap.default2(OfBytes4)));
      let allFound: Pinned<Found> = Found.default();
      const modules = pinned(new Vec<Pinned<ModuleWithTrees> | null>());
      // `parseTaskData.lowestDepth`, indexed by `FoundFile.first`: the lowest number of steps
      // into packages (`increaseDepth`) that a task for the file has run at.
      const depths = pinned(new Vec<u32>());
      const earlyPrefetch: Lasting<(Prefetch | null)[]> = only<Prefetch | null>(null);
      const findRootFiles = (listedAnew: Lasting<Pinned<Buf>[]> | null): Pinned<RootFiles> => {
        if (listedAnew !== null) {
          numbers.forgetAll();
          allFound = Found.default();
          modules.length = 0;
          depths.length = 0;
        }
        let roots: Lasting<Pinned<Buf>[]>;
        let listedRoots: Lasting<Pinned<Buf>[]> | null;
        if (listedAnew !== null) {
          roots = listedAnew;
          listedRoots = listedAnew;
        } else if (
          listedAnew === null &&
          (rootFileNames.kind === RootFileNamesKind.Listed || rootFileNames.kind === RootFileNamesKind.ListedAndFound)
        ) {
          const rootFileNamesRoots: Lasting<Pinned<Buf>[]> =
            rootFileNames.kind === RootFileNamesKind.Listed
              ? rootFileNames.value
              : rootFileNames.kind === RootFileNamesKind.ListedAndFound
                ? rootFileNames.first
                : unreachable();
          roots = rootFileNamesRoots;
          listedRoots = null;
        } else {
          if (!(listedAnew === null && rootFileNames.kind === RootFileNamesKind.Unlisted)) unreachable();
          const list = rootFileNames.value;
          makeOnce(earlyPrefetch, 0, () => Prefetch.expectingSeeds());
          catchUp();
          const prefetch = earlyPrefetch[0]!;
          const loadEarly = (path: Bytes): void => {
            if (!(options2.rootsReadWhenNamed.hasBytes(path) || (compile !== null && compile.host.isSeenOnlyByName(path)))) {
              prefetch.addSeed(resolver.keep(path), false);
              return;
            }
          };
          const roots2 = list(loadEarly).all();
          roots = roots2;
          listedRoots = roots2;
        }
        const roots2: Lasting<Pinned<Buf>[]> = roots;
        const listedRoots2: Lasting<Pinned<Buf>[]> | null = listedRoots;
        const hasRootFiles = roots2.length !== 0 || compile !== null;
        const starts = pinned(new Vec<u32>());
        // `processAllProgramFiles`: without root files there are no libraries and no automatic type directives.
        const withoutFile = pinned(new Vec<[Pinned<Visit>, Pinned<Problem>]>());
        const libsWithoutFile = pinned(new Vec<[Pinned<Visit>, Pinned<Problem>]>());
        // They have their numbers, so the files of the project are numbered alike whichever of them are read.
        const waitingRoots = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
        for (const lib of options2.libs.all()) {
          const stem = libFileStem(lib.bytes());
          const entry = pinned(concat(letters("lib."), stem, letters(".d.ts")));
          const reason: IncludeReason = { kind: IncludeReasonKind.LibFile, value: options2.specifiesLib ? entry : null } as IncludeReason;
          const path = pinned(libPath(resolver, options2, stem));
          const error = unsupportedExtensionOfLib(host, options2, path.bytes());
          if (!hasRootFiles) continue;
          if (error !== null) {
            const message = pinned(referenceProblem(options2, error, path.bytes()));
            const name = path.bytes();
            libsWithoutFile.push([new Visit(reason, Buf.of(name), 0), message]);
          } else {
            const file = numbers.add(path.bytes(), true, modules, depths, allFound);
            const path2 = path.bytes();
            const x = options2.rootsReadWhenNamed.hasBytes(path2) || (compile !== null && compile.host.isSeenOnlyByName(path2));
            if (x) {
              waitingRoots.insert(file);
            } else {
              starts.push(file);
            }
          }
        }
        const libsEnd = starts.length;
        const rootOfStart = pinned(new Vec<u32>());
        // Missing root files have a task too.
        const missingRoots = pinned(new Vec<Bytes>());
        for (let index = 0; index < roots2.length; index++) {
          const root = roots2[index];
          const fileName: Pinned<Buf> | null | ThrownU32 = rootFileName(host, options2, root.bytes());
          if (!(!(fileName instanceof ThrownU32) && fileName === null)) {
            if (!(fileName instanceof ThrownU32) && fileName !== null) {
              const found = fileName as Pinned<Buf>;
              // Nothing is read.
              const file = numbers.add(found.bytes(), false, modules, depths, allFound);
              // The root files are the first of `rootTasks`, and the first task for a file name is the one that is loaded (`loadedTask`): it has no `libFile`.
              allFound.files.room[file].isLib = false;
              const path = found.bytes();
              if (options2.rootsReadWhenNamed.hasBytes(path) || (compile !== null && compile.host.isSeenOnlyByName(path))) {
                waitingRoots.insert(file);
                continue;
              }
              rootOfStart.push(index >>> 0);
              starts.push(file);
            } else {
              if (!(fileName instanceof ThrownU32)) unreachable();
              const code = fileName.error;
              missingRoots.push(root.bytes());
              // The code of a compile build says what the program is made of. The list of its project doesn't.
              if (compile === null) {
                const message = pinned(referenceProblem(options2, code, root.bytes()));
                const reason: IncludeReason = { kind: IncludeReasonKind.RootFile, value: index } as IncludeReason;
                const name = root.bytes();
                withoutFile.push([new Visit(reason, Buf.of(name), 0), message]);
              }
            }
          }
        }
        withoutFile.add(libsWithoutFile.all());
        libsWithoutFile.length = 0;
        // `collectFiles`, `seen[data]`: of the tasks for one path only the first is walked, and the `processingDiagnostics` of the others are dropped.
        const walked = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
        withoutFile.retain((given): boolean => {
          const visit = given[0];
          return walked.insert(Buf.of(cowDeref_U8s(toPath(visit.name.bytes(), isCaseSensitive))));
        });
        const rootsEnd = starts.length;
        // `addAutomaticTypeDirectiveTasks`: the last of `rootTasks`, for this file name.
        const containingFile = pinned(inside(options2.baseDir.bytes(), INFERRED_TYPES_CONTAINING_FILE));
        const hasAutomaticTask =
          hasRootFiles && !allFound.files.all().some(x => isSamePath(x.path.pretty, containingFile.bytes(), isCaseSensitive));
        const directives = hasAutomaticTask ? pinned(automaticTypeDirectives(host, resolver, options2)) : pinned(new Vec<Pinned<Buf>>());
        // Its entry in `taskDataByPath`.
        let automaticTask: FileId | null = null;
        if (hasAutomaticTask && host.isFile(containingFile.bytes())) {
          const task = numbers.add(containingFile.bytes(), false, modules, depths, allFound);
          // The last of `rootTasks` runs first.
          allFound.files.room[task].isRead = false;
          allFound.files.room[task].isLoaded = true;
          depths.room[task] = 0;
          automaticTask = task;
        }
        const automaticTracer: Pinned<Records<DiagAndArgs>> | null = options2.traceResolution ? new Records<DiagAndArgs>() : null;
        // `subTasks` of that task.
        const automatic = pinned(new Vec<SubTask>());
        for (const name of directives.all()) {
          const typeReferenceAndId = resolver.resolveTypeReferenceAndId(
            name.bytes(),
            containingFile.bytes(),
            ResolutionMode.None,
            automaticTracer,
          );
          if (typeReferenceAndId !== null) {
            const path = typeReferenceAndId[0];
            const isExternal = typeReferenceAndId[1];
            const packageId = typeReferenceAndId[2];
            const file = numbers.add(path.bytes(), false, modules, depths, allFound);
            automatic.push(
              new SubTask(file, /* increasesDepth */ isExternal, /* isElidedOnDepth */ false, allFound.packageOfTask(file, packageId)),
            );
          } else if (!(typeReferenceAndId === null && isText(name.bytes(), "*"))) {
            // `*` matches whatever exists.
            const reason: IncludeReason = {
              kind: IncludeReasonKind.AutomaticTypeDirectiveFile,
              first: pinned(name.clone()),
              second: null,
            } as IncludeReason;
            const message = pinned(Problem.new(2688, [name.bytes()], { kind: ConfigLocationKind.Nowhere }));
            withoutFile.push([new Visit(reason, Buf.ofText(""), 0), message]);
          }
        }
        const foundFiles = allFound.files.all();
        const count = foundFiles.length;
        const seeds = pinned(new Vec<[Bytes, boolean]>());
        for (let fileId = 0; fileId < count; fileId++) {
          const found = foundFiles[fileId];
          if (!found.isRead) continue;
          if (waitingRoots.has(fileId)) continue;
          seeds.push([found.path.pretty, found.isLib]);
        }
        return new RootFiles(
          roots2,
          listedRoots2,
          starts.moved(),
          libsEnd,
          rootsEnd,
          rootOfStart.moved(),
          missingRoots.moved(),
          withoutFile.moved(),
          automaticTask,
          automaticTracer,
          automatic.moved(),
          seeds.moved(),
        );
      };
      let rootFiles: Pinned<RootFiles> | null = null as Pinned<RootFiles> | null;
      let codeFiles: Pinned<CodeFiles> | null =
        build !== null
          ? build.loadCodeFiles(spawnBackgroundReaders, earlyPrefetch, () => {
              if (rootFiles === null) {
                host.runRegionsInline(() => {
                  rootFiles = findRootFiles(null);
                });
                makeOnce(earlyPrefetch, 0, () => Prefetch.expectingSeeds());
                catchUp();
                const prefetch = earlyPrefetch[0]!;
                const rootFiles2 = rootFiles;
                const all: Lasting<Pinned<RootFiles>[]> = rootFiles2 !== null ? [rootFiles2] : [];
                for (const part of all) {
                  const bytess = part.seeds.all();
                  for (const [path, isLib] of bytess) {
                    prefetch.addSeed(path, isLib);
                  }
                }
                prefetch.finishSeeds();
                return;
              }
            })
          : null;
      steps.end("files of code");
      const found = rootFiles;
      let rootFiles2: Pinned<RootFiles>;
      if (found !== null) {
        rootFiles2 = found;
      } else {
        const rootFiles = findRootFiles(null);
        const isSet = earlyPrefetch[0] !== null;
        catchUp();
        if (isSet) {
          const prefetch = earlyPrefetch[0]!;
          const all = rootFiles.seeds.all();
          for (const [path, isLib] of all) {
            prefetch.addSeed(path, isLib);
          }
          prefetch.finishSeeds();
        }
        rootFiles2 = rootFiles;
      }
      let rootFiles3: Pinned<RootFiles> = rootFiles2 as Pinned<RootFiles>;
      if (rootFileNames.kind === RootFileNamesKind.ListedAndFound) {
        const listWithFound = rootFileNames.second;
        const roots = listWithFound();
        if (roots !== null) {
          rootFiles3 = findRootFiles(roots.all());
          const isSet = earlyPrefetch[0] !== null;
          catchUp();
          if (isSet) {
            const prefetch = earlyPrefetch[0]!;
            const all = rootFiles3.seeds.all();
            for (const [path, isLib] of all) {
              prefetch.addSeed(path, isLib);
            }
          }
        }
      }
      const roots = rootFiles3.roots;
      const listedRoots = rootFiles3.listedRoots;
      const starts = pinned(rootFiles3.starts.moved());
      const libsEnd = rootFiles3.libsEnd;
      const rootsEnd = rootFiles3.rootsEnd;
      const rootOfStart = pinned(rootFiles3.rootOfStart.moved());
      const missingRoots = pinned(rootFiles3.missingRoots.moved());
      const withoutFile = pinned(rootFiles3.withoutFile.moved());
      const automaticTask = rootFiles3.automaticTask;
      const automaticTracer = rootFiles3.automaticTracer;
      const automatic = pinned(rootFiles3.automatic.moved());
      const seeds = pinned(rootFiles3.seeds.moved());
      // Each gets a number. A table that grows in an arena leaves every smaller one behind.
      const codeFileCount = codeFiles !== null ? codeFiles.entries.length : 0;
      modules.reserve(codeFileCount);
      depths.reserve(codeFileCount);
      allFound.files.reserve(codeFileCount);
      const add = (
        path: Bytes,
        isLib: boolean,
        modules: Pinned<Vec<Pinned<ModuleWithTrees> | null>>,
        depths: Pinned<Vec<u32>>,
        found: Pinned<Found>,
      ): FileId => numbers.add(path, isLib, modules, depths, found);
      const hasRootFiles = roots.length !== 0 || compile !== null;
      const rootFileCount = allFound.files.length;
      const programErrors = pinned(new Records<Problem>());
      // A file is checked under the project that governs it, and the globals and modules that its `types` declare are what it was written against.
      const all: Lasting<Pinned<CodeLoadContext>[]> = build !== null ? [build] : [];
      for (const part of all) {
        for (const project of pinned(part.projects.getNamingTypes()).all()) {
          const build2 = build!;
          const resolver2 = projectResolversResolverFor(build2.projectResolvers, resolver, project);
          const containingFile = pinned(inside(project.baseDir.bytes(), INFERRED_TYPES_CONTAINING_FILE));
          for (const name of pinned(automaticTypeDirectives(host, resolver2, project)).all()) {
            const typeReferenceAndId = resolver2.resolveTypeReferenceAndId(name.bytes(), containingFile.bytes(), ResolutionMode.None, null);
            if (typeReferenceAndId !== null) {
              const path = typeReferenceAndId[0];
              const isExternal = typeReferenceAndId[1];
              const packageId = typeReferenceAndId[2];
              const file = add(path.bytes(), false, modules, depths, allFound);
              if (automatic.all().every(x => x.file !== file))
                automatic.push(
                  new SubTask(file, /* increasesDepth */ isExternal, /* isElidedOnDepth */ false, allFound.packageOfTask(file, packageId)),
                );
            }
          }
        }
      }
      // So are those that the files which it lists declare, whether or not anything imports them.
      const codeLoadContexts: Lasting<Pinned<CodeLoadContext>[]> = build !== null ? [build] : [];
      for (const part of codeLoadContexts) {
        for (const root of pinned(part.projects.listFiles(host)).all()) {
          const fileName: Pinned<Buf> | null | ThrownU32 = rootFileName(host, options2, root.bytes()) as Pinned<Buf> | null | ThrownU32;
          if (!(!(fileName instanceof ThrownU32) && fileName !== null)) continue;
          const path = fileName as Pinned<Buf>;
          const known = modules.length;
          const file = add(path.bytes(), false, modules, depths, allFound);
          if (file === known)
            automatic.push(new SubTask(file, /* increasesDepth */ false, /* isElidedOnDepth */ false, /* package_ */ null));
        }
      }
      for (const item of automatic.all()) {
        starts.push(item.file);
      }
      // Imports that are resolved without adding the file to the program: they resolve if the
      // file is in the program for another reason.
      const onlyFound = pinned(new Vec<[u32, u32, ResolutionMode, Bytes]>());
      // `processingDiagnostics` of the tasks for imported files with an extension that the
      // program doesn't support, each at the import: the file and the span.
      const unsupported = pinned(new Vec<[u32, u32, u32, Pinned<Problem>]>());
      const automaticSubTasks = automatic.all();
      const queued = pinned(new Vec<[SubTask, u32]>());
      {
        {
          for (let i = libsEnd; i < rootsEnd; i++) {
            const file = starts.room[i];
            // `singleThreadedWorkGroup.fns`: the tasks that `filesParser.start` has queued, each with
            // the `depth` it was called with. The task that's queued last runs first. With several
            // threads tsgo runs them in any order.
            // A root that a compile loads only because it may be evaluated is no text of the program's own. It begins where a file
            // of a package does, so that what the program also loads has the depth that it has without this root.
            const name = allFound.files.room[file].path.pretty;
            const task = new SubTask(
              file,
              /* increasesDepth */ compile !== null && compile.host.isEvaluatedText(name),
              /* isElidedOnDepth */ false,
              /* package_ */ null,
            );
            queued.push([task, 0]);
          }
          for (let i = 0; i < libsEnd; i++) {
            const file = starts.room[i];
            const name = allFound.files.room[file].path.pretty;
            const task = new SubTask(
              file,
              /* increasesDepth */ compile !== null && compile.host.isEvaluatedText(name),
              /* isElidedOnDepth */ false,
              /* package_ */ null,
            );
            queued.push([task, 0]);
          }
        }
        for (const automaticSubTask of automaticSubTasks) {
          queued.push([automaticSubTask, 0]);
        }
      }
      // `subTasks` of the tasks that are loaded and haven't started them yet.
      const notStarted = pinned(HashMapHashMap.default2<FileId, Pinned<Vec<SubTask>>, typeof OfFileId>(OfFileId));
      // `subTasks` of one file. Reused for the next.
      let subTasks: Pinned<Vec<SubTask>> = new Vec<SubTask>();
      const packageJsonInfoCache = pinned(PackageJsonInfoCache.default());
      // `pathForLibFileResolutions`. The libraries of the options are resolved while `rootTasks` is built.
      const libResolutions = pinned(new Vec<[Pinned<Buf>, Pinned<Records<DiagAndArgs>>]>());
      if ((options2.traceResolution as boolean) && hasRootFiles) {
        for (const lib of options2.libs.all()) {
          tracePathForLibFile(host, resolver, options2, libFileStem(lib.bytes()), packageJsonInfoCache, libResolutions);
        }
      }
      // The last of `rootTasks` runs first.
      const diagAndArgss: Pinned<Records<DiagAndArgs>> | null = automaticTracer !== null ? tracerIntoTraces(automaticTracer) : null;
      const automaticTraces = diagAndArgss ?? pinned(new Records<DiagAndArgs>());
      packageJsonInfoCache.getPackageJsonInfos(host, automaticTraces.all());
      const earlyPrefetch2 = earlyPrefetch[0];
      const prefetch = earlyPrefetch2 !== null && earlyPrefetch2.finishEarlyLoad() ? earlyPrefetch2 : Prefetch.new(seeds);
      for (let i = rootFileCount; i < allFound.files.length; i++) {
        const found = allFound.files.room[i];
        if (!found.isRead) continue;
        prefetch.addSeed(found.path.pretty, found.isLib);
      }
      // True once `filesAreFound` has been called.
      let areFound: boolean = false as boolean;
      // Indexed by `FileId`. `Some` for a file that still needs `hir` and `bound`: its `Loaded.parse`, or `null` if
      // another file gets that parse.
      const parsesToTake = pinned(new Vec<u32 | null | undefined>());
      // Indexed by `Loaded.parse`.
      const isParseTaken = pinned(new Vec<boolean>());
      // `Module.edges` of one file. Reused for the next.
      const edges = pinned(new Vec<u32>());
      const traces = pinned(new Vec<Pinned<Records<DiagAndArgs>>>());
      // `rootTasks`: the root files, the libraries, the automatic type directives (`null`) and
      // what they resolve to.
      const all2: Lasting<(u32 | null)[]> = [null];
      const rootTasks = pinned(new Vec<u32 | null>());
      {
        for (let i = libsEnd; i < rootsEnd; i++) {
          rootTasks.push(starts.room[i]);
        }
        for (let i = 0; i < libsEnd; i++) {
          rootTasks.push(starts.room[i]);
        }
      }
      for (const item of [null] as const) {
        rootTasks.push(item);
      }
      for (let i = rootsEnd; i < starts.length; i++) {
        rootTasks.push(starts.room[i]);
      }
      if (codeFiles !== null) {
        const tables = pinned(new RootTables(host, modules, depths, allFound, queued, rootTasks));
        codeFiles.register(prefetch, add, tables);
      }
      let nextRootTask: usize = 0;
      // (the edges of a file, how many of them have been followed)
      const stack = pinned(new Vec<[Lasting<u32[]>, usize]>());
      const seen = pinned(new Vec<boolean>());
      // `redirectFilesByPath`: a copy of a package file, and the one that is in the program.
      const redirects = pinned(new Vec<[u32, u32]>());
      // `redirectFilesByPath`: the name of a copy of a package file, and the copy that is kept.
      const packageCopies = pinned(new Vec<[Bytes, u32]>());
      // The files that `collectFiles` reaches under more than one spelling of their name.
      const respelled = pinned(new Vec<u32>());
      // The `traceResolution` log, in order.
      const log = pinned(new Records<DiagAndArgs>());
      // Caches `add`'s result for each path, indexed by `Resolution.number`.
      const filesByNumber = pinned(new Vec<u32 | null>());
      // Runs on this thread while the other threads load. See `prefetchFiles`.
      const putInOrder = (allAreLoaded: () => void): void => {
        // Loading has already finished, so nothing runs concurrently. Report that before
        // ordering any file.
        if (prefetch.isDone()) {
          allAreLoaded();
          areFound = true as boolean;
          filesAreFound(0);
        }
        outer: for (;;) {
          // `singleThreadedWorkGroup.RunAndWait`. The body is the function that
          // `filesParser.start` queues for a task.
          for (;;) {
            const subTask: [SubTask, u32] | null = queued.length > 0 ? queued.pop() : null;
            if (subTask === null) break;
            const task = subTask[0];
            const depth = subTask[1];
            const data = allFound.files.room[task.file].first;
            // "Propagate packageId to data if we have one and data doesn't yet"
            allFound.files.room[data].package_ = allFound.files.room[data].package_ ?? task.package_;
            const depth2 = (depth + bitOf(task.increasesDepth)) >>> 0;
            // "If we're seeing this task at a lower depth than before, reprocess its subtasks to
            // ensure they are loaded." A task starts its sub tasks only once.
            const startsSubTasks = depth2 < depths.room[data];
            if (startsSubTasks) depths.room[data] = depth2;
            if (task.isElidedOnDepth && depth2 > options2.maxNodeModuleJsDepth) continue;
            allFound.files.room[data].isLoaded = true;
            // `data.tasks`
            const tasks = task.file;
            const all: Lasting<u32[]> = [data, tasks];
            const from = bitOf(data === task.file);
            for (let i = from; i < 2; i++) {
              const id = all[i];
              const file = allFound.files.room[id];
              const path = file.path.pretty;
              const isLib = file.isLib;
              if (!file.isRead) continue;
              if (modules.room[id] !== null) {
                if (startsSubTasks) {
                  const i = notStarted.find(id);
                  const waiting: Pinned<Vec<SubTask>> | null = i !== null ? pinned(notStarted.rows.remove_2(i)) : null;
                  if (waiting !== null) {
                    for (const item of waiting.all()) {
                      queued.push([item, depth2]);
                    }
                  }
                }
                continue;
              }
              const ofCode: Pinned<Loaded> | null =
                codeFiles !== null && build !== null ? codeFiles.takeLoadedIntoTypesProgram(build, id) : null;
              let loaded: Pinned<Loaded> | null = ofCode ?? prefetch.take(path, isLib);
              if (loaded === null) {
                // `prefetchFiles` couldn't predict this file. Load it now, along with the
                // unpredicted files of the queued tasks.
                prefetch.wait();
                allAreLoaded();
                const subTasks = queued.all();
                const all: Lasting<u32[]> = [id];
                const missing = pinned(new Vec<u32>());
                {
                  for (const subTask of subTasks) {
                    if (!!(
                      subTask[0].isElidedOnDepth && (subTask[1] + bitOf(subTask[0].increasesDepth)) >>> 0 > options2.maxNodeModuleJsDepth
                    ))
                      continue;
                    const item = allFound.files.room[subTask[0].file].first;
                    if (modules.room[item] !== null) continue;
                    if (CodeFiles.hasLoaded(codeFiles, item)) continue;
                    missing.push(item);
                  }
                  for (const item of [id] as const) {
                    if (modules.room[item] !== null) continue;
                    if (CodeFiles.hasLoaded(codeFiles, item)) continue;
                    missing.push(item);
                  }
                }
                sharedSortUnstable<FileId>(missing.all(), u32Cmp);
                missing.dedup((x, y) => x === y);
                const missingAll = missing.all();
                const missing2 = pinned(new Vec<Pinned<FoundFile>>());
                for (const item of missingAll) {
                  const file = allFound.files.room[item];
                  const pinned2 = file as Pinned<FoundFile>;
                  if (!(pinned2.isRead && !prefetch.has(pinned2.path.pretty, pinned2.isLib))) continue;
                  missing2.push(file);
                }
                const foundFiles = missing2.all();
                const results = pinned(new Vec<Pinned<GuardedBy2<Pinned<Loaded> | null>>>());
                results.reserve(foundFiles.length);
                for (const foundFile of foundFiles) {
                  results.push(GuardedBy2.new<Pinned<Loaded> | null>(null));
                }
                const foundFiles2 = missing2.all();
                const paths = pinned(new Vec<Bytes>());
                paths.reserve(foundFiles2.length);
                for (const item of foundFiles2) {
                  paths.push(item.path.pretty);
                }
                host.parallel(paths.length, (at: usize): void => {
                  const isPart = isReadInPart(host, build !== null, paths.room[at]);
                  const text = readTypesFile(host, isPart, paths.room[at]);
                  const next = pinned(
                    Files.loadOne(
                      session,
                      run,
                      host,
                      resolver,
                      options2,
                      atoms,
                      paths.room[at],
                      missing2.room[at].isLib,
                      text,
                      build,
                      (given: Lasting<[SemaAtom, ResolutionMode, boolean][]>): void => {},
                    ),
                  );
                  using made = results.room[at].lock();
                  made.unsynchronizedValue = next;
                });
                const bytess = paths.all();
                const guardedBys = results.all();
                const count = Math.min(bytess.length, guardedBys.length);
                for (let i2 = 0; i2 < count; i2++) {
                  const path = bytess[i2];
                  using made = guardedBys[i2].lock();
                  const loaded = made.unsynchronizedValue;
                  made.unsynchronizedValue = null as Pinned<Loaded> | null;
                  if (loaded !== null) prefetch.insert(path, loaded);
                }
                loaded = prefetch.remove(path);
              }
              const loaded2: Pinned<Loaded> | null = loaded;
              if (loaded2 === null) continue;
              subTasks.length = 0;
              const all2 = loaded2.referenceNumbers.all();
              const count = all2.length;
              const bytess = loaded2.references.all();
              const bytessCount = bytess.length;
              for (let i2 = 0; i2 < bytessCount; i2++) {
                const number = i2 < count ? all2[i2] : NOT_NUMBERED;
                const reference = bytess[i2];
                const path = reference[0];
                const isLib = reference[1];
                const increasesDepth = reference[2];
                const packageId = reference[3];
                const found = allFound;
                let file: FileId;
                if (number === NOT_NUMBERED) {
                  file = add(path, isLib, modules, depths, found);
                } else {
                  if (number >= filesByNumber.length) filesByNumber.resize(number + 1, null);
                  if (filesByNumber.room[number] === null) filesByNumber.room[number] = add(path, isLib, modules, depths, found);
                  file = filesByNumber.room[number]!;
                }
                subTasks.push(new SubTask(file, increasesDepth, /* isElidedOnDepth */ false, allFound.packageOfTask(file, packageId)));
              }
              const bytess2: Lasting<[u32, u32, Bytes, u32][]> = loaded2.unsupportedLibs.all();
              for (const [start, end, path, code] of bytess2) {
                // Only one task loads the file, so report this once, however many files
                // refer to it.
                const fileName = displayedPath(path);
                if (
                  !unsupported.all().some(x => isSame(x[3].args.room[0].bytes(), cowDeref_U8s(fileName))) &&
                  !withoutFile.all().some(x => isSamePath(x[0].name.bytes(), path, isCaseSensitive))
                ) {
                  const problem = pinned(referenceProblem(options2, code, path));
                  unsupported.push([id, start, end, problem]);
                }
              }
              // `loadOne` created an empty map in another thread's arena. Replace it
              // with one in this thread's.
              loaded2.module.module.imports.become(
                HashbrownMapHashMap.withCapacityAndHasherIn<[SemaAtom, ResolutionMode], FileId, typeof OfU32AndResolutionMode>(
                  loaded2.imports.length,
                  OfU32AndResolutionMode,
                ),
              );
              for (const import2 of loaded2.imports.all()) {
                const { spec, mode, path, increasesDepth, isImportable } = import2;
                if (!import2.shouldAddFile) {
                  if (isImportable) onlyFound.push([id, spec, mode, path]);
                  continue;
                }
                const unsupportedExtension = import2.unsupportedExtension;
                if (unsupportedExtension !== null) {
                  const { code, span } = unsupportedExtension;
                  // Only one task loads the file, so report this once, however many
                  // files refer to it.
                  if (span !== null) {
                    const pos = span[0];
                    const end = span[1];
                    if (!unsupported.all().some(x => isSame(x[3].args.room[0].bytes(), cowDeref_U8s(displayedPath(path))))) {
                      const problem = pinned(referenceProblem(options2, code, path));
                      unsupported.push([id, pos, end, problem]);
                    }
                  }
                  continue;
                }
                const number = import2.number;
                const found = allFound;
                let file: FileId;
                if (number === NOT_NUMBERED) {
                  file = add(path, false, modules, depths, found);
                } else {
                  if (number >= filesByNumber.length) filesByNumber.resize(number + 1, null);
                  if (filesByNumber.room[number] === null) filesByNumber.room[number] = add(path, false, modules, depths, found);
                  file = filesByNumber.room[number]!;
                }
                if (isImportable) loaded2.module.module.imports.insert([spec, mode], file);
                // `isJsFileFromNodeModules`
                subTasks.push(
                  new SubTask(
                    file,
                    increasesDepth,
                    /* isElidedOnDepth */ increasesDepth && isJavascriptFile(host, path) && contains(path, letters("/node_modules/")),
                    allFound.packageOfTask(file, import2.packageId),
                  ),
                );
              }
              edges.length = 0;
              for (const subTask of subTasks.all()) {
                edges.push(subTask.file);
              }
              loaded2.module.module.edges = sliceIn<FileId>(edges.all());
              if (options2.traceResolution as boolean) {
                // A library gets its `SourceFileMetaData` without a lookup.
                if (!isLib) packageJsonInfoCache.loadSourceFileMetaData(host, path);
                const fileTrace = pinned(loaded2.typeResolutionsTrace.taken());
                packageJsonInfoCache.getPackageJsonInfos(host, fileTrace.all());
                const list = loaded2.module.trees.hir.references;
                const referenceKinds: Lasting<[ReferenceKind, u32, u32, ResolutionMode][]> = list !== null ? list.all() : [];
                for (const [kind, value] of referenceKinds) {
                  if (kind === ReferenceKind.Lib && !options2.noLib) {
                    const lib = referencedLib(host, options2, atoms.bytes(value));
                    if (lib !== null) tracePathForLibFile(host, resolver, options2, lib.bytes(), packageJsonInfoCache, libResolutions);
                  }
                }
                const importTrace = loaded2.resolutionsTrace;
                packageJsonInfoCache.getPackageJsonInfos(host, importTrace.all());
                fileTrace.add(importTrace.all());
                importTrace.length = 0;
                const x = Math.max(traces.length, id + 1);
                const x2 = (): Pinned<Records<DiagAndArgs>> => {
                  return new Records<DiagAndArgs>();
                };
                traces.resizeWith(x, x2);
                traces.room[id] = fileTrace as Pinned<Records<DiagAndArgs>>;
              }
              loaded2.module.module.path.become(allFound.files.room[id].path);
              allFound.files.room[id].parse = loaded2.parse;
              modules.room[id] = loaded2.module;
              // `w.start(loader, taskByFileName.subTasks, data.lowestDepth)`
              if (startsSubTasks) {
                for (const subTask of subTasks.all()) {
                  queued.push([subTask, depth2]);
                }
              } else {
                const old = subTasks;
                subTasks = new Vec<SubTask>();
                notStarted.insert(id, old);
              }
            }
          }
          // Copies of a package file share a parse. It can only be taken once all files are loaded.
          prefetch.wait();
          allAreLoaded();
          const old = areFound;
          areFound = true as boolean;
          if (!old) filesAreFound(0);
          // The part of `collectFiles` that logs and picks which copy of a package file is in the program.
          // `declarationOrder` does the ordering.
          seen.resize(modules.length, false);
          const x = (): Pinned<Records<DiagAndArgs>> => {
            return new Records<DiagAndArgs>();
          };
          traces.resizeWith(modules.length, x);
          parsesToTake.resize(modules.length, undefined);
          for (;;) {
            const last = stack.length - 1;
            let file: FileId;
            if (stack.length > 0) {
              const all = stack.room[last][0];
              const at = stack.room[last][1];
              if (!(at < all.length)) {
                stack.length > 0 ? stack.pop() : null;
                continue;
              }
              const edge = all[at];
              stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1];
              file = edge;
            } else {
              const at = nextRootTask;
              if (!(at < rootTasks.length)) {
                if (codeFiles !== null) codeFiles.installRemainingFiles(modules, depths.all(), allFound, seen.all());
                return;
              }
              const task = rootTasks.room[at];
              nextRootTask++;
              if (task === null) {
                log.add(automaticTraces.all());
                automaticTraces.length = 0;
                continue;
              }
              file = task;
            }
            const file2 = file;
            const allFoundFile = allFound.files.room[file2];
            const path = allFoundFile.path.pretty;
            const first = allFoundFile.first;
            // `!task.loaded`
            if (!allFound.files.room[first].isLoaded) continue;
            // `seen[data]`
            if (allFound.files.room[first].named === null) allFound.files.room[first].named = file2;
            const named = allFound.files.room[first].named!;
            if (named !== file2) {
              respelled.push(named);
              const old = seen.room[file2];
              seen.room[file2] = true as boolean;
              if (!old) redirects.push([file2, named]);
              continue;
            }
            if (seen.room[file2]) continue;
            // `packageIdToSourceFile != nil && data.packageId.Name != ""`
            if (!options2.retainsDuplicatePackages) {
              const package_ = allFound.files.room[first].package_;
              if (package_ !== null && (compile === null || isDeclarationFileName(path))) {
                if (allFound.retainedCopies.room[package_] === null) allFound.retainedCopies.room[package_] = file2;
                const retainedCopy = allFound.retainedCopies.room[package_]!;
                if (retainedCopy !== file2) {
                  seen.room[file2] = true as boolean;
                  redirects.push([file2, retainedCopy]);
                  packageCopies.push([path, retainedCopy]);
                  log.add(traces.room[file2].all());
                  traces.room[file2].length = 0;
                  continue;
                }
              }
            }
            if (automaticTask === file2) {
              log.add(automaticTraces.all());
              automaticTraces.length = 0;
            } else if (modules.room[file2] === null) {
              // This copy is the one that's kept, but it hasn't been read. Queue its task again as if for the
              // first time, then repeat this step.
              const last = stack.length - 1;
              if (stack.length > 0) {
                stack.room[last] = [stack.room[last][0], stack.room[last][1] - 1];
              } else {
                nextRootTask--;
              }
              allFound.files.room[file2].isRead = true;
              const task: SubTask = new SubTask(file2, /* increasesDepth */ false, /* isElidedOnDepth */ false, /* package_ */ null);
              const old = depths.room[first];
              depths.room[first] = 0xffffffff;
              queued.push([task, old]);
              continue outer;
            }
            // This copy is in the program. Another file that shares the `Parse` has already taken it if the
            // tasks gave them different package ids.
            const slot = allFound.files.room[file2].parse;
            allFound.files.room[file2].parse = null;
            if (slot !== null) {
              isParseTaken.resize(Math.max(isParseTaken.length, slot + 1), false);
              const isTaken = isParseTaken.room[slot];
              isParseTaken.room[slot] = true;
              parsesToTake.room[file2] = !isTaken ? slot : null;
            }
            seen.room[file2] = true;
            log.add(traces.room[file2].all());
            traces.room[file2].length = 0;
            // Sub tasks that were never started aren't loaded.
            const hasStarted = !notStarted.has(file2);
            const module = modules.room[file2];
            const edges: Lasting<FileId[]> =
              module !== null && hasStarted
                ? module.module.edges
                : !(module !== null && hasStarted) && automaticTask === file2
                  ? subarray(starts.room, rootsEnd, starts.length)
                  : [];
            stack.push([edges, 0]);
          }
        }
      };
      steps.end("root files, numbers of the files of code");
      Files.prefetchFiles(session, run, host, resolver, options2, atoms, build, prefetch, putInOrder);
      steps.end("files of types, in order");
      const byPath = numbers.byPath;
      // The task for the automatic type directives isn't a file.
      if (automaticTask !== null) seen.room[automaticTask] = false as boolean;
      const iterator: Pinned<IntoKeys<FileId, Pinned<Vec<SubTask>>>> = new IntoKeys<FileId, Pinned<Vec<SubTask>>>(notStarted.intoIter());
      for (let file: FileId | null = iterator.next(ownNext); file !== null; file = iterator.next(ownNext)) {
        const module = modules.room[file];
        if (module !== null) module.module.edges = [];
      }
      // A spelling that `collectFiles` never reached still names the same file.
      const foundFiles = allFound.files.all();
      for (let task = 0; task < foundFiles.length; task++) {
        const foundFile = foundFiles[task];
        const named = allFound.files.room[foundFile.first].named;
        if (named !== null && named !== task) {
          const old = seen.room[task];
          seen.room[task] = true;
          if (!old) redirects.push([task >>> 0, named]);
        }
      }
      sharedSortUnstable<FileId>(respelled.all(), u32Cmp);
      respelled.dedup((x, y) => x === y);
      // Only the files that `collectFiles` reached are in the program, and only one copy of a
      // package file. The paths of the other copies map to that copy.
      if (redirects.length !== 0 || !seen.all().every(x => x)) {
        const all = redirects.all();
        for (const [copy_] of all) {
          seen.room[copy_] = false;
        }
        const renumbered = pinned(vecOf(filled<u32 | null>(modules.length, null)));
        const end = modules.length;
        let count = 0;
        for (let new_ = 0; new_ < end; new_++) {
          if (!seen.room[new_]) continue;
          const i = count++;
          renumbered.room[new_] = i >>> 0;
        }
        const redirectsAll = redirects.all();
        for (const [copy_, retainedCopy] of redirectsAll) {
          renumbered.room[copy_] = renumbered.room[retainedCopy];
          // `lowestDepth` belongs to the path, however it is spelled. A copy of a package
          // file has its own.
          depths.room[retainedCopy] = depths.room[allFound.files.room[retainedCopy].first];
        }
        if (codeFiles !== null) codeFiles.renumber(renumbered.all());
        let file: usize = 0;
        modules.retain((given): boolean => {
          file++;
          return seen.room[file - 1];
        });
        eachModule(host, modules.all(), (given, module) => {
          // An elided task doesn't load anything, so edges to it are dropped. `collectFiles`
          // continues from the task for the automatic type directives to its sub tasks, so an
          // edge to that task becomes edges to them.
          const edges = pinned(new Vec<u32>(128));
          for (const edge of module.module.edges) {
            const tasks: Lasting<FileId[]> = automaticTask === edge ? subarray(starts.room, rootsEnd, starts.length) : [edge];
            for (const task of tasks) {
              const new_ = renumbered.room[task];
              if (new_ !== null) edges.push(new_);
            }
          }
          module.module.edges = sliceIn<FileId>(edges.all());
          module.module.imports.retainFileId((given, target) => {
            const new_ = renumbered.room[aimed<u32>(target)];
            if (new_ !== null) {
              aim<u32>(target, new_);
              return true;
            }
            return false;
          });
        });
        let file2: usize = 0;
        depths.retain((given): boolean => {
          file2++;
          return seen.room[file2 - 1];
        });
        let file3: usize = 0;
        parsesToTake.retain((given): boolean => {
          file3++;
          return seen.room[file3 - 1];
        });
        byPath.files.retainVecFileId((given, file) => {
          const new_ = renumbered.room[aimed<u32>(file)];
          if (new_ !== null) {
            aim<u32>(file, new_);
            return true;
          }
          return false;
        });
        const respelledAll = respelled.all();
        const bytess = packageCopies.all();
        {
          for (let i = 0; i < respelledAll.length; i++) {
            const file = respelledAll[i];
            respelledAll[i] = renumbered.room[file] ?? file;
          }
          for (let i = 0; i < bytess.length; i++) {
            const file = bytess[i][1];
            bytess[i] = [bytess[i][0], renumbered.room[file] ?? file];
          }
        }
        let kept = 0;
        for (let i = 0; i < onlyFound.length; i++) {
          const item = onlyFound.room[i];
          const isInProgram = seen.room[onlyFound.room[i][0]];
          const file = onlyFound.room[i][0];
          onlyFound.room[i] = [renumbered.room[file] ?? file, onlyFound.room[i][1], onlyFound.room[i][2], onlyFound.room[i][3]];
          if (isInProgram) swap(onlyFound.room, kept++, i);
        }
        onlyFound.length = kept;
        let kept2 = 0;
        for (let i = 0; i < unsupported.length; i++) {
          const item = unsupported.room[i];
          const isInProgram = seen.room[unsupported.room[i][0]];
          const file = unsupported.room[i][0];
          unsupported.room[i] = [renumbered.room[file] ?? file, unsupported.room[i][1], unsupported.room[i][2], unsupported.room[i][3]];
          if (isInProgram) swap(unsupported.room, kept2++, i);
        }
        unsupported.length = kept2;
        const startsAll = starts.all();
        for (let i = 0; i < startsAll.length; i++) {
          const file = startsAll[i];
          startsAll[i] = renumbered.room[file] ?? file;
        }
      }
      programErrors.add(pinned(resolver.resolutionProblems()).all());
      const resolutionModes = onlyFound.all();
      for (const [id, spec, mode, path] of resolutionModes) {
        const target = byPath.get(path);
        if (target !== null) {
          const module = modules.room[id];
          if (module !== null) module.module.imports.insert([spec, mode], target);
        }
      }
      // `redirectFilesByPath`: the paths that alias a file that is stored under another path.
      const bytess = packageCopies.all();
      const set = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
      for (const item of bytess) {
        set.insert(item[1]);
      }
      const packageCopiesBytess = packageCopies.all();
      const set2 = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
      for (const item of packageCopiesBytess) {
        set2.insert(item[0]);
      }
      const redirectTargets = pinned(mapIn<FileId, Lasting<Bytes[]>, typeof OfFileId>(OfFileId));
      if (set.all.length !== 0) {
        const duplicates = pinned(HashMapHashMap.default2<FileId, Pinned<Vec<Bytes>>, typeof OfFileId>(OfFileId));
        const bytess = packageCopies.all();
        for (const [path, id] of bytess) {
          const entryBytess = duplicates.getOrInsertWith(id, () => new Vec<Bytes>());
          entryBytess.push(path);
        }
        const iterator: Pinned<IntoIter<FileId, Pinned<Vec<Bytes>>>> = duplicates.intoIter();
        for (let next: [FileId, Pinned<Vec<Bytes>>] | null = iterator.next(); next !== null; next = iterator.next()) {
          const id = next[0];
          const paths = next[1];
          sharedSort_U8s(paths.all());
          // `tasksSeenByNameIgnoreCase`
          redirectTargets.insertFileId(id, sliceIn<Bytes>(paths.all()));
        }
      }
      const count = modules.length;
      const isReferredTo = pinned(new Vec<boolean>());
      isReferredTo.reserve(count);
      for (let i = 0; i < count; i++) {
        isReferredTo.push(false);
      }
      // Ambient modules with `export .. from "./relative"` (2439), and ambient modules and files with
      // `export .. from "a" with { type: 1 }` (2858). The other errors reported there depend on which files import
      // from them (`Checker.modulesIsImportedByName`).
      const ambientWithUnresolvedReexports = GuardedBy.new<Pinned<Vec<SemaAtom>>, Vec<SemaAtom>>(new Vec<u32>());
      const filesWithUnresolvedReexports = GuardedBy.new<Pinned<HashSet<FileId, typeof OfFileId>>, HashSet<FileId, typeof OfFileId>>(
        HashSet.default2<FileId, typeof OfFileId>(OfFileId),
      );
      const hasTypeOnlyStars = only<boolean>(false);
      const summaries = pinned(new Vec<Pinned<GuardedBy2<Pinned<ModuleSummary> | null>>>());
      summaries.reserve(count);
      for (let i = 0; i < count; i++) {
        summaries.push(GuardedBy2.new<Pinned<ModuleSummary> | null>(null));
      }
      steps.end("files that stay, with their new numbers");
      // All the work on a module that doesn't involve other modules. A module is thousands of bytes, so each
      // single-threaded walk over all of them costs at least one cache miss per module.
      eachModule(host, modules.all(), (at, module) => {
        // The arena of the thread that runs this closure.
        const slot = parsesToTake.room[at];
        if (slot !== undefined) {
          const parse: Parse | null = slot !== null ? prefetch.takeParse(slot) : null;
          Files.setParse(host, options2, atoms, module, parse);
        }
        if (codeFiles !== null) codeFiles.finishModule(at >>> 0, module.module);
        module.module.isFromExternalLibrary = depths.room[at] > 0;
        // `GetSourceFileForResolvedModule`: an import of a referenced project's source resolves to its declaration
        // file, if that file is in the program.
        const builtImports = pinned(new Vec<[u32, u32]>());
        const list = module.module.unbuiltImports;
        if ((list !== null ? list.all() : []).length !== 0) {
          const unbuiltImports = module.module.unbuiltImports;
          const resolutionModes: Lasting<[u32, ResolutionMode, u32, u32][]> = unbuiltImports !== null ? unbuiltImports.all() : [];
          const yes = pinned(new Vec<[u32, ResolutionMode, u32, u32]>());
          const no = pinned(new Vec<[u32, ResolutionMode, u32, u32]>());
          for (const resolutionMode of resolutionModes) {
            if (module.module.imports.containsKey([resolutionMode[0], resolutionMode[1]])) {
              yes.push(resolutionMode);
            } else {
              no.push(resolutionMode);
            }
          }
          for (const ye of yes.all()) {
            builtImports.push([ye[3], module.module.imports.get_2([ye[0], ye[1]])!]);
          }
          const redirectedImports = module.module.redirectedImports;
          const redirected: Pinned<Vec<[SemaAtom, ResolutionMode, SemaAtom]>> = vecCopied<[u32, ResolutionMode, u32]>(
            redirectedImports !== null ? redirectedImports.all() : [],
          );
          for (const ye of yes.all()) {
            redirected.push([ye[0], ye[1], ye[3]]);
          }
          module.module.redirectedImports = fewIn(redirected);
          module.module.unbuiltImports = fewIn(no);
        }
        if (set.all.length !== 0) {
          const added = pinned(new Vec<[u32, ResolutionMode, u32]>());
          const iterator: Pinned<HashbrownMapIter<[SemaAtom, ResolutionMode], FileId>> = intoIter<
            [SemaAtom, ResolutionMode],
            FileId,
            HashbrownMapHashMap<[SemaAtom, ResolutionMode], FileId, typeof OfU32AndResolutionMode>
          >(module.module.imports);
          for (let next: [[SemaAtom, ResolutionMode], FileId] | null = iterator.next(); next !== null; next = iterator.next()) {
            const spec = next[0][0];
            const mode = next[0][1];
            const target = next[1];
            if (!set.has(target)) continue;
            const resolverOfModule: [Pinned<Resolver>, Bytes] = CodeLoadContext.resolverOfModule(build, resolver, module.module);
            const resolverOfModuleResolver = resolverOfModule[0];
            const from: Bytes = resolverOfModule[1];
            const found = resolverOfModuleResolver.resolveModuleName(atoms.bytes(spec), from, mode);
            if (found !== null) {
              if (set2.has(found.fileName)) added.push([spec, mode, atoms.intern(found.fileName)]);
            }
          }
          if (added.length !== 0) {
            const list = module.module.redirectedImports;
            const redirected: Pinned<Vec<[SemaAtom, ResolutionMode, SemaAtom]>> = vecCopied<[u32, ResolutionMode, u32]>(
              list !== null ? list.all() : [],
            );
            redirected.add(added.all());
            added.length = 0;
            module.module.redirectedImports = fewIn(redirected);
          }
        }
        const { module: module2, trees } = module;
        const ref = new Ref<Cow<Lasting<Diagnostic[]>, Pinned<Records<Diagnostic>>>>(trees.hir.diagnostics);
        keepList_HirDiagnostic(session, ref);
        trees.hir.diagnostics = ref.value;
        const ref2 = new Ref<Cow<Lasting<[MemberId, Bytes][]>, Pinned<Vec<[MemberId, Bytes]>>>>(trees.hir.jsdocMemberComments);
        keepList<[MemberId, Bytes]>(session, ref2);
        trees.hir.jsdocMemberComments = ref2.value;
        const ref3 = new Ref<Cow<Lasting<[FnId, Pinned<Diagnostic>][]>, Pinned<Vec<[FnId, Pinned<Diagnostic>]>>>>(
          trees.hir.jsdocParamErrors,
        );
        keepList<[FnId, Pinned<Diagnostic>]>(session, ref3);
        trees.hir.jsdocParamErrors = ref3.value;
        // The merge appends symbols on the thread that called `load`, so move these lists to its arena. No other
        // list of a module grows after this.
        trees.bound.symbols.transferTo();
        transferArena(trees.transientSymbols);
        const { hir, bound } = trees;
        const targetCount = module2.edges.length + module2.imports.len() + module2.codeEdges.length;
        const targets = pinned(roomy<u32>(targetCount));
        targets.add(module2.edges);
        const iterator: Pinned<Values<[SemaAtom, ResolutionMode], FileId>> = module2.imports.getValues();
        for (let next: FileId | null = iterator.next(); next !== null; next = iterator.next()) {
          targets.push(next);
        }
        targets.add(module2.codeEdges);
        const targetsOfDeclarations = (module2.isInTypesProgram as boolean) ? targets.length - module2.codeEdges.length : targets.length;
        for (const target of targets.all()) {
          isReferredTo.room[target] = true;
        }
        const list2 = hir.modules;
        const modules2: Lasting<SemaHirModule[]> = list2 !== null ? list2.all() : [];
        for (const declared of modules2) {
          const declaredName = declared.name;
          if (declaredName.kind !== ModuleNameKind.String) continue;
          const name = declaredName.value;
          const range: [usize, usize] = declared.body.range();
          const ids = hir.ids;
          const from = range[0];
          const to = range[1];
          let holds: boolean = false;
          for (let i = from; i < to; i++) {
            const s = stmtIdFrom(ids[i]);
            const kind = hir.stmts[s].kind as StmtKind;
            const holds2: boolean =
              kind.kind === StmtKindTag.ExportNamed && isRelative(atoms.bytes(hir.exports[kind.value].spec))
                ? true
                : kind.kind === StmtKindTag.ExportStar && isRelative(atoms.bytes(kind.spec))
                  ? true
                  : isReexportWithInvalidAttributes(hir, s);
            if (holds2) {
              holds = true;
              break;
            }
          }
          if (holds) {
            using made = ambientWithUnresolvedReexports.lock();
            made.unsynchronizedValue.push(name);
          }
        }
        if (module2.facts.hasReexportsWithInvalidAttributes) {
          const file = at >>> 0;
          using made = filesWithUnresolvedReexports.lock();
          made.unsynchronizedValue.insert(file);
        }
        // `getAlternativeContainingModules` searches the exports of every module of the
        // program for a symbol.
        let isAlternativeContainer: boolean = options2.emitsDeclarations;
        if (isAlternativeContainer) {
          const stmts = hir.stmts;
          let holds: boolean = false;
          for (const stmt of stmts) {
            const kind = stmt.kind;
            let holds2: boolean;
            switch (kind.kind) {
              case StmtKindTag.ExportNamed:
              case StmtKindTag.ExportStar:
                holds2 = true;
                break;
              case StmtKindTag.ExportDefault:
                holds2 = expressionIsAlias(hir, kind.value);
                break;
              case StmtKindTag.ExportAssign:
                holds2 = expressionIsAlias(hir, kind.value);
                break;
              case StmtKindTag.ImportEquals: {
                const it = kind.value;
                const list = hir.importEquals;
                holds2 = ((list !== null ? list.all() : [])[it].flags & FLAGS_EXPORT) >>> 0 === FLAGS_EXPORT;
                break;
              }
              default:
                holds2 = false;
            }
            if (holds2) {
              holds = true;
              break;
            }
          }
          isAlternativeContainer = holds;
        }
        // `checkExternalModuleExports` for a file with an `export *` reports in other files,
        // which look for such a file (`Checker.isExportOfFileCheckedBefore`).
        const mayBeLeaf =
          module2.addsNoGlobals && !isAlternativeContainer && (bound.exportStars !== null ? bound.exportStars.all() : []).length === 0;
        const exportStars = bound.exportStars;
        const all: Lasting<[u32, u32][]> = exportStars !== null ? exportStars.all() : [];
        if (
          all.some(x => {
            const star = x[1];
            const kind = hir.stmts[star].kind;
            return kind.kind === StmtKindTag.ExportStar && kind.typeOnly;
          })
        ) {
          hasTypeOnlyStars[0] = true;
        }
        const mayBeUnread =
          (module2.addsNoGlobals as boolean) &&
          !isAlternativeContainer &&
          codeFiles !== null &&
          module2.compiled === null &&
          (hir.kind === FileKind.Ts || hir.kind === FileKind.Tsx);
        const packageJsonDirectory = module2.packageJsonDirectory;
        const mayBeEmitted = sourceFileMayBeEmitted(options2, module2, isCaseSensitive);
        let x: u64;
        if (isCaseSensitive) {
          const name = module2.path.pretty;
          x = isAscii(name) ? hashAsciiLowercase(0n, name) : hashAsciiLowercase(0n, toFileNameLowerCase(name).bytes());
        } else {
          x = 0n;
        }
        const hashOfName = x;
        const symbols = bound.symbols.len();
        const identifiers = module2.identifiers;
        const typeNodes = hir.types.length;
        const isLib = module2.isLib;
        const listsDeclarationsForEveryTask = module2.compiled !== null && BuiltinTypeSymbols.canListDeclarationsOf(hir);
        const holds =
          !module2.isModule() ||
          hir.isScriptWithCode ||
          (bound.globalAugmentations !== null ? bound.globalAugmentations.all() : []).length !== 0;
        const holds2 = holds || (bound.umdGlobals !== null ? bound.umdGlobals.all() : []).length !== 0;
        const holds3 = holds2 || (bound.patternAmbientModules !== null ? bound.patternAmbientModules.all() : []).length !== 0;
        const declaresGlobals = holds3 || (bound.ambientModules !== null ? bound.ambientModules.all() : []).length !== 0;
        const next = pinned(
          new ModuleSummary(
            /* fileName */ module2.path.pretty,
            packageJsonDirectory,
            mayBeEmitted,
            hashOfName,
            symbols,
            identifiers,
            typeNodes,
            module2.edges,
            isLib,
            targets.moved(),
            builtImports.moved(),
            mayBeLeaf,
            listsDeclarationsForEveryTask,
            mayBeUnread,
            /* isUnreadUnlessReached */ false,
            declaresGlobals,
            targetsOfDeclarations,
          ),
        );
        {
          using made = summaries.room[at].lock();
          made.unsynchronizedValue = next as Pinned<ModuleSummary> | null;
        }
        // `Files.settleText`
        if (!mayBeUnread) {
          const ref = new Ref<Cow<Bytes, Pinned<Buf>>>(trees.hir.text);
          keepList_U8(session, ref);
          trees.hir.text = ref.value;
          return;
        }
      });
      steps.end("each module by itself");
      const moduleWithTreess = modules.all();
      const modules2 = pinned(new Records<ModuleCell>());
      modules2.reserve(moduleWithTreess.length);
      for (const item of moduleWithTreess) {
        modules2.push(ModuleCell.new(item!));
      }
      const guardedBys = summaries.all();
      const summaries2 = pinned(new Records<ModuleSummary>());
      summaries2.reserve(guardedBys.length);
      for (const guardedBy of guardedBys) {
        const old = guardedBy.unsynchronizedValue;
        guardedBy.unsynchronizedValue = null;
        summaries2.push(old!);
      }
      // For each declaration file that's read instead of a source: a name of that source.
      const redirectedFrom = pinned(HashMapHashMap.default2<FileId, SemaAtom, typeof OfFileId>(OfFileId));
      const rootOfStartAll = rootOfStart.all();
      const count2 = Math.min(rootsEnd - libsEnd, rootOfStartAll.length);
      for (let i = 0; i < count2; i++) {
        const start = starts.room[libsEnd + i];
        const root = rootOfStartAll[i];
        const rootsRoot = roots[root];
        // Each source's task has its own `seen[data]`, so a second source for one target counts as
        // a second spelling of its name.
        if (options2.parseFileRedirect(rootsRoot.bytes()) !== null) redirectedFrom.insert(start, atoms.intern(rootsRoot.bytes()));
      }
      const hasRedirects = options2.referencedProjects.rows.keys.length !== 0 && !options2.noResolve;
      for (const item of modules2.all()) {
        if (!hasRedirects) continue;
        const from = item.module.module.path.pretty;
        const list = item.trees().hir.references;
        const referenceKinds: Lasting<[ReferenceKind, u32, u32, ResolutionMode][]> = list !== null ? list.all() : [];
        for (const [kind, value] of referenceKinds) {
          if ((kind as ReferenceKind) !== ReferenceKind.Path) continue;
          const name = pinned(referencedPath(atoms.bytes(value), from));
          const file: Pinned<Buf> | ThrownU32 = referencedFile(host, options2, name.bytes(), from) as Pinned<Buf> | ThrownU32;
          if (!!(file instanceof ThrownU32)) continue;
          const source = file as Pinned<Buf>;
          const output = options2.parseFileRedirect(source.bytes());
          const target: FileId | null = output !== null ? byPath.get(output) : null;
          if (target !== null) {
            const atomsSource = atoms.intern(source.bytes());
            if (redirectedFrom.getOrInsert(target, atomsSource) !== atomsSource && !respelled.all().includes(target))
              respelled.push(target);
          }
        }
      }
      for (const item of summaries2.all()) {
        const all = item.builtImports.all();
        for (const [source, target] of all) {
          if (redirectedFrom.getOrInsert(target, source) !== source && !respelled.all().includes(target)) respelled.push(target);
        }
      }
      const redirectedFromIterator: Pinned<IntoIter<FileId, SemaAtom>> = redirectedFrom.intoIter();
      for (let next: [FileId, SemaAtom] | null = redirectedFromIterator.next(); next !== null; next = redirectedFromIterator.next()) {
        const target = next[0];
        const source = next[1];
        modules2.room[target].module.module.projectReferenceSource = source;
      }
      const made = ambientWithUnresolvedReexports.lock();
      let atoms2: Pinned<Vec<SemaAtom>>;
      try {
        atoms2 = pinned(made.unsynchronizedValue.taken());
      } finally {
        made.drop();
      }
      const ambientWithUnresolvedReexports2 = atoms2;
      const made2 = filesWithUnresolvedReexports.lock();
      let hashSet: Pinned<HashSet<FileId, typeof OfFileId>>;
      try {
        const next = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
        const old = next;
        made2.unsynchronizedValue.swapWith(old);
        hashSet = old;
      } finally {
        made2.drop();
      }
      const filesWithUnresolvedReexports2: Pinned<HashSet<FileId, typeof OfFileId>> = hashSet;
      const all3 = ambientWithUnresolvedReexports2.all();
      const patterns = pinned(new Vec<u32>());
      for (const item of all3) {
        if (!containsChar(atoms.bytes(item), ch("*"))) continue;
        patterns.push(item);
      }
      const all4 = ambientWithUnresolvedReexports2.all();
      const set3 = pinned(HashSet.default2<SemaAtom, typeof AtomOfU32>(AtomOfU32));
      for (const value of all4) {
        if (!!containsChar(atoms.bytes(value), ch("*"))) continue;
        set3.insert(value);
      }
      if (ambientWithUnresolvedReexports2.length !== 0 || filesWithUnresolvedReexports2.all.length !== 0) {
        for (const item of modules2.all()) {
          const trees = item.trees();
          const imports = pinned(item.module.module.imports.getValues());
          let holds: boolean = false;
          for (;;) {
            const next = imports.next();
            if (next === null) break;
            if (filesWithUnresolvedReexports2.has(next)) {
              holds = true;
              break;
            }
          }
          let importsFromUnresolvedReexports: boolean = holds;
          if (!importsFromUnresolvedReexports) {
            const { hir, bound } = trees;
            if (ambientWithUnresolvedReexports2.length === 0) {
              importsFromUnresolvedReexports = false;
            } else if (bound.isUnbound as boolean) {
              // The tree of a module that waits may be gone. These are the names in its import and export statements.
              const specifiers = bound.specifiers;
              let holds: boolean = false;
              for (const specifier of specifiers) {
                let finish = set3.has(specifier);
                if (!finish) {
                  finish = patterns.all().some(x => {
                    const name = atoms.bytes(x);
                    const text = atoms.bytes(specifier);
                    const star = indexOfCharUsize(name, ch("*")) ?? name.length;
                    const from = star + 1;
                    const prefix = cut(name, 0, star);
                    const suffix = from <= name.length ? cut(name, from) : NOTHING;
                    return text.length >= prefix.length + suffix.length && startsWith(text, prefix) && endsWith(text, suffix);
                  });
                }
                if (finish) {
                  holds = true;
                  break;
                }
              }
              importsFromUnresolvedReexports = holds;
            } else {
              const imports = hir.imports;
              let holds: boolean = false;
              for (const import2 of imports) {
                const spec = import2.spec;
                let finish = set3.has(spec);
                if (!finish) {
                  finish = patterns.all().some(x => {
                    const name = atoms.bytes(x);
                    const text = atoms.bytes(spec);
                    const star = indexOfCharUsize(name, ch("*")) ?? name.length;
                    const from = star + 1;
                    const prefix = cut(name, 0, star);
                    const suffix = from <= name.length ? cut(name, from) : NOTHING;
                    return text.length >= prefix.length + suffix.length && startsWith(text, prefix) && endsWith(text, suffix);
                  });
                }
                if (finish) {
                  holds = true;
                  break;
                }
              }
              let holds2: boolean = holds;
              if (!holds2) {
                const exports = hir.exports;
                let holds: boolean = false;
                for (const export2 of exports) {
                  const spec = export2.spec;
                  let finish = set3.has(spec);
                  if (!finish) {
                    finish = patterns.all().some(x => {
                      const name = atoms.bytes(x);
                      const text = atoms.bytes(spec);
                      const star = indexOfCharUsize(name, ch("*")) ?? name.length;
                      const from = star + 1;
                      const prefix = cut(name, 0, star);
                      const suffix = from <= name.length ? cut(name, from) : NOTHING;
                      return text.length >= prefix.length + suffix.length && startsWith(text, prefix) && endsWith(text, suffix);
                    });
                  }
                  if (finish) {
                    holds = true;
                    break;
                  }
                }
                holds2 = holds;
              }
              importsFromUnresolvedReexports = holds2;
            }
          }
          item.module.module.importsFromUnresolvedReexports = importsFromUnresolvedReexports;
        }
      }
      // `Files.newSymbol` adds symbols that no file declares to the first file's symbols, so
      // the first file is never a leaf.
      const moduleSummarys = summaries2.all();
      for (let i = 1; i < moduleSummarys.length; i++) {
        const summary = moduleSummarys[i];
        if (summary.mayBeLeaf && !isReferredTo.room[i]) {
          const module = modules2.room[i];
          const importsFromOne = module.module.module.importsFromUnresolvedReexports;
          module.module.module.isLeaf = !importsFromOne && !summary.listsDeclarationsForEveryTask;
          module.module.module.isReadByEveryTask = !importsFromOne && summary.listsDeclarationsForEveryTask;
        }
      }
      const moduleSummarys2 = summaries2.all();
      const moduleCells = modules2.all();
      const count3 = Math.min(moduleSummarys2.length, moduleCells.length);
      for (let i = 0; i < count3; i++) {
        const summary = moduleSummarys2[i];
        const module = moduleCells[i];
        if (!summary.mayBeUnread) continue;
        summary.isUnreadUnlessReached = !module.module.module.importsFromUnresolvedReexports;
      }
      const isRead = pinned(vecOf<Read>(filled<Read>(count, Read.No)));
      // What is bound looks into what it refers to.
      const pending2 = pinned(new Vec<[u32, boolean]>());
      for (let item = 0; item < count; item++) {
        if (!!(item !== 0 && modules2.room[item].trees().bound.isUnbound && summaries2.room[item].isUnreadUnlessReached)) continue;
        pending2.push([item >>> 0, false]);
      }
      for (;;) {
        const fileId: [FileId, boolean] | null = pending2.length > 0 ? pending2.pop() : null;
        if (fileId === null) break;
        const file = fileId[0];
        const isNamed = fileId[1];
        const module = modules2.room[file];
        const now = module.trees().bound.isBoundInPart && !isNamed ? Read.Part : Read.Whole;
        if (isRead.room[file] >= now) continue;
        isRead.room[file] = now as Read;
        if ((now as Read) === Read.Whole) {
          for (const target of summaries2.room[file].targets.all()) {
            pending2.push([target, target !== file]);
          }
          continue;
        }
        const path = module.module.module.path.pretty;
        const specifierUses = module.trees().hir.specifierUses;
        const set2 = pinned(HashSet.default2<SemaAtom, typeof AtomOfU32>(AtomOfU32));
        for (const value of specifierUses) {
          if (!host.isSeenByEveryFile(path, value.pos)) continue;
          set2.insert(value.spec);
        }
        const iterator: Pinned<HashbrownMapIter<[SemaAtom, ResolutionMode], FileId>> = module.module.module.imports.iter();
        const edges = module.module.module.edges;
        {
          for (const edge of edges) {
            pending2.push([edge, edge !== file]);
          }
          for (;;) {
            const next = iterator.next();
            if (next === null) break;
            if (!set2.has(next[0][0])) continue;
            const target = next[1];
            pending2.push([target, target !== file]);
          }
        }
      }
      const moduleCells2 = modules2.all();
      const moduleSummarys3 = summaries2.all();
      const count4 = Math.min(moduleCells2.length, moduleSummarys3.length);
      const reads = isRead.all();
      const count5 = Math.min(count4, reads.length);
      const unbound = pinned(new Vec<Pinned<GuardedBy2<[boolean, Pinned<ModuleCell>, Pinned<ModuleSummary>]>>>());
      for (let i = 0; i < count5; i++) {
        const module = moduleCells2[i];
        const moduleSummary = moduleSummarys3[i];
        const isRead = reads[i];
        const bound = module.trees().bound;
        if (!((bound.isUnbound as boolean) || (bound.isBoundInPart && isRead === Read.Whole))) continue;
        unbound.push(
          GuardedBy2.new<[boolean, Pinned<ModuleCell>, Pinned<ModuleSummary>]>([!((isRead as Read) === Read.No), module, moduleSummary]),
        );
      }
      const unboundGuardedBys = unbound.all();
      const sizes = pinned(new Vec<usize>());
      sizes.reserve(unboundGuardedBys.length);
      for (const unboundGuardedBy of unboundGuardedBys) {
        const unbound = unboundGuardedBy.lock();
        let x: usize;
        try {
          if (unbound.unsynchronizedValue[0]) {
            x = unbound.unsynchronizedValue[1].module.module.facts.sourceLen;
          } else {
            x = 0;
          }
        } finally {
          unbound.drop();
        }
        sizes.push(x);
      }
      parallelLargestFirst(host, sizes.all(), (at): void => {
        using unbound2 = unbound.room[at].lock();
        const [, module, summary] = unbound2.unsynchronizedValue;
        const module2 = module.module;
        if (!unbound2.unsynchronizedValue[0]) {
          const stub = stubOf(module2.trees.hir);
          const noTables = BoundInInArena.emptyIn();
          module2.setTrees(stub, noTables);
          module2.module.isLeaf = true;
          return;
        }
        const forParsing = build !== null ? build.typesFileParseOptions(module2.module.path.pretty) : options2.forParsing();
        Files.bindReached(session, run, host, forParsing, atoms, module2);
        const { hir, bound } = module2.trees;
        const ref = new Ref<Cow<Lasting<Diagnostic[]>, Pinned<Records<Diagnostic>>>>(hir.diagnostics);
        keepList_HirDiagnostic(session, ref);
        hir.diagnostics = ref.value;
        const ref2 = new Ref<Cow<Lasting<[MemberId, Bytes][]>, Pinned<Vec<[MemberId, Bytes]>>>>(hir.jsdocMemberComments);
        keepList<[MemberId, Bytes]>(session, ref2);
        hir.jsdocMemberComments = ref2.value;
        const ref3 = new Ref<Cow<Lasting<[FnId, Pinned<Diagnostic>][]>, Pinned<Vec<[FnId, Pinned<Diagnostic>]>>>>(hir.jsdocParamErrors);
        keepList<[FnId, Pinned<Diagnostic>]>(session, ref3);
        hir.jsdocParamErrors = ref3.value;
        bound.symbols.transferTo();
        summary.symbols = bound.symbols.len();
        summary.typeNodes = hir.types.length;
        return;
      });
      steps.end("leaves, what is read, binding of what is reached");
      CodeLoadContext.finish(build);
      // `tasksSeenByNameIgnoreCase`: only where they are different files.
      const caseVariants = pinned(new Vec<Pinned<Vec<[Bytes, u32]>>>());
      // Detects two missing roots that have the same path but are spelled differently.
      const spelled = pinned(HashMapHashMap.default2<Cow<Bytes, Pinned<Buf>>, Bytes, typeof OfCowU8s>(OfCowU8s));
      let isRespelled: boolean = false;
      for (const name of missingRoots.all()) {
        const bytes = spelled.findOrInsert(toPath(name, isCaseSensitive), name);
        isRespelled ||= !isSame(spelled.rows.values.room[bytes], name);
      }
      if (isRespelled) respelled.push(count);
      if (isCaseSensitive) {
        const hashes = pinned(HashSet.default2<u64, typeof OfU644>(OfU644));
        const moduleSummarys = summaries2.all();
        const bytess = missingRoots.all();
        const packageCopiesBytess = packageCopies.all();
        const set2 = pinned(HashSet.default2<u64, typeof OfU644>(OfU644));
        {
          for (let i = 0; i < moduleSummarys.length; i++) {
            const moduleSummarysHash = moduleSummarys[i].hashOfName;
            if (hashes.insert(moduleSummarysHash)) continue;
            set2.insert(moduleSummarysHash);
          }
          {
            for (const value of packageCopiesBytess) {
              const name = value[0];
              const ascii = isAscii(name);
              const x = value[1];
              const hash2: u64 = ascii ? hashAsciiLowercase(0n, name) : hashAsciiLowercase(0n, toFileNameLowerCase(name).bytes());
              if (hashes.insert(hash2)) continue;
              set2.insert(hash2);
            }
            for (const item of bytess) {
              const hash2: u64 = isAscii(item) ? hashAsciiLowercase(0n, item) : hashAsciiLowercase(0n, toFileNameLowerCase(item).bytes());
              if (hashes.insert(hash2)) continue;
              set2.insert(hash2);
            }
          }
        }
        if (set2.all.length !== 0) {
          const byLowerCase = pinned(HashMapHashMap.default2<Pinned<Buf>, Pinned<Vec<[Bytes, FileId]>>, typeof OfBuf>(OfBuf));
          // (name, file, `hashOfName`)
          const moduleSummarys = summaries2.all();
          const bytess = missingRoots.all();
          const packageCopiesBytess = packageCopies.all();
          const vec: Pinned<Vec<[Bytes, FileId, u64]>> = new Vec<[Bytes, u32, u64]>();
          for (let i = 0; i < moduleSummarys.length; i++) {
            const it = moduleSummarys[i];
            vec.push([it.fileName, i >>> 0, it.hashOfName]);
          }
          {
            for (const item of packageCopiesBytess) {
              const name = item[0];
              const ascii = isAscii(name);
              vec.push([name, item[1], ascii ? hashAsciiLowercase(0n, name) : hashAsciiLowercase(0n, toFileNameLowerCase(name).bytes())]);
            }
            for (const item of bytess) {
              vec.push([
                item,
                count,
                isAscii(item) ? hashAsciiLowercase(0n, item) : hashAsciiLowercase(0n, toFileNameLowerCase(item).bytes()),
              ]);
            }
          }
          for (const item of vec.all()) {
            if (!set2.has(item[2])) continue;
            const name = item[0];
            const file = item[1];
            const bytess = byLowerCase.getOrInsertWith(toFileNameLowerCase(name), () => new Vec<[Bytes, u32]>());
            bytess.push([name, file]);
          }
          const iterator: Pinned<IntoValues<Pinned<Buf>, Pinned<Vec<[Bytes, FileId]>>>> = new IntoValues<
            Pinned<Buf>,
            Pinned<Vec<[Bytes, FileId]>>
          >(byLowerCase.intoIter());
          for (let next: Pinned<Vec<[Bytes, FileId]>> | null = iterator.next(); next !== null; next = iterator.next()) {
            if (!(next.length > 1)) continue;
            caseVariants.push(next);
          }
        }
      }
      const included = pinned(
        new Included(
          host,
          options2,
          atoms,
          modules2.all(),
          byPath,
          roots,
          starts.all(),
          libsEnd,
          rootsEnd,
          rootOfStart.all(),
          /* explainedInDiagnostics */ new Vec<Pinned<Buf>>(),
          /* topElementsInConfiguration */ undefined,
          /* fileSpecByPath */ null,
        ),
      );
      // None of their reasons is a reference in a file.
      const explained = pinned(included.explainTasksWithoutFile(withoutFile.all()));
      const problems = explained.all();
      const programErrorsProblems = programErrors.all();
      const programErrors2 = pinned(new Records<Problem>());
      for (const problem of problems) {
        programErrors2.push(problem[1]);
      }
      for (const programErrorsProblem of programErrorsProblems) {
        programErrors2.push(programErrorsProblem);
      }
      const pathErrors: [Pinned<Records<Problem>>, Pinned<Buf> | null] = outputPathErrors(included, summaries2.all(), unsupported);
      const outputPathErrors2 = pathErrors[0];
      const commonSourceDirectory: Pinned<Buf> | null = pathErrors[1];
      programErrors2.add(outputPathErrors2.all());
      const casingErrors = pinned(included.fileCasingErrors(respelled.all(), caseVariants.all(), compile !== null));
      const casingErrorsProblems = casingErrors.all();
      for (const [at, problem] of casingErrorsProblems) {
        if (at !== null) {
          const file = at[0];
          const start = at[1];
          const end = at[2];
          unsupported.push([file, start, end, problem]);
        } else {
          programErrors2.push(problem);
        }
      }
      const explainedInDiagnostics = pinned(included.explainedInDiagnostics.moved());
      const moduleSummarys4 = summaries2.all();
      let total: usize = 0;
      const bases = pinned(vecOf<u32>([0]));
      for (const item of moduleSummarys4) {
        const len = item.symbols;
        total += len;
        bases.push(total);
      }
      const symbols = new Bases(exactCopy(bases.all()), []);
      const moduleSummarys5 = summaries2.all();
      let total2: usize = 0;
      const bases2 = pinned(vecOf<u32>([0]));
      for (const item of moduleSummarys5) {
        const len = 0 as usize;
        total2 += len;
        bases2.push(total2);
      }
      const memo = pinned(Memo.new(new Bases(exactCopy(bases2.all()), [])));
      // It already has every atom in the files, since no file is added to the program from here on.
      const atoms3 = run !== null && compile === null ? Interner.over(session, atoms) : atoms;
      const codeGraph = pinned(CodeFiles.intoCodeGraph(codeFiles, modules2.all(), session));
      const noSymbol = new Sym(0, SYMBOL_ID_NONE);
      const in2 = pinned(SymbolMap.newIn());
      const bytes: Bytes | null = commonSourceDirectory !== null ? allocSliceCopy2(commonSourceDirectory.bytes()) : null;
      const hostIsCaseSensitive = host.isCaseSensitive();
      const mapIn2 = pinned(mapIn<SemaAtom, Sym, typeof AtomOfU32>(AtomOfU32));
      const ambientPatternsByEnd: Lasting<Lasting<u32[]>[]> = [];
      const mapIn3 = pinned(mapIn<SemaAtom, Sym, typeof AtomOfU32>(AtomOfU32));
      const mapIn4 = pinned(mapIn<Sym, Sym, typeof OfSym>(OfSym));
      const mapIn5 = pinned(mapIn<Sym, Pinned<Vec<Sym>>, typeof OfSym>(OfSym));
      const setIn2 = pinned(setIn<Sym, typeof OfSym>(OfSym));
      const mapIn6 = pinned(mapIn_SymSymbolMap());
      const mapIn7 = pinned(mapIn_SymSymbolMap());
      const setIn3 = pinned(setIn<FileId, typeof OfFileId>(OfFileId));
      const vec = GuardedBy.new<Pinned<Vec<[Sym, Pinned<ModuleSymbolLinks>]>>, Vec<[Sym, Pinned<ModuleSymbolLinks>]>>(
        new Vec<[Sym, Pinned<ModuleSymbolLinks>]>(),
      );
      const modulesResolvedAtMerge: Lasting<Sym[]> = [];
      const modulesWithNestedExportCollisions: Lasting<Sym[]> = [];
      const aliasesFromNestedExportCollisions: Lasting<[Sym, u32][]> = [];
      const failedLookups: Lasting<FailedLookup[]> = [];
      const mapIn8 = pinned(mapIn<Sym, Sym, typeof OfSym>(OfSym));
      const x = hasTypeOnlyStars[0];
      const inAliasSymbolLinks = pinned(ValuesBySymbol.new<AliasSymbolLinks>(symbols));
      const emptyIn = pinned(ModuleSymbolLinks.emptyIn());
      const all5: Lasting<u32[]> = [];
      const all6: Lasting<u32[]> = [];
      const globalTypes: Lasting<GlobalType[]> = [];
      const sessionKeep = programErrors2;
      const keep2 = unsupported;
      const mapIn9 = pinned(mapIn<Bytes, Json, typeof OfBytes4>(OfBytes4));
      const linkedDirectories: Lasting<[Bytes, Bytes][]> = [];
      const moduleSummarys6 = summaries2.all();
      const vec2 = pinned(new Vec<[u32, u32]>());
      vec2.reserve(moduleSummarys6.length);
      for (const item of moduleSummarys6) {
        vec2.push([item.identifiers, item.typeNodes]);
      }
      const resolutionTrace: Lasting<DiagAndArgs[]> = [];
      const sliceIn2 = sliceIn<FileId>(starts.all());
      const sliceIn3 = sliceIn<u32>(rootOfStart.all());
      const bufs: Lasting<Pinned<Buf>[]> = listedRoots !== null ? listedRoots : options2.files.all();
      const sliceIn4 = sliceIn<[Bytes, FileId]>(packageCopies.all());
      const keep3 = explainedInDiagnostics;
      const files = new Files(
        modules2.moved(),
        options2,
        /* globals */ in2.moved(),
        /* moduleLinksAtMerge */ vec.moved(),
        memo.moved(),
        COMPONENTS_EMPTY,
        /* commonSourceDirectory */ bytes,
        ambientPatternsByEnd,
        modulesResolvedAtMerge,
        modulesWithNestedExportCollisions,
        aliasesFromNestedExportCollisions,
        failedLookups,
        /* order */ all5,
        /* ranks */ all6,
        globalTypes,
        /* programErrors */ sessionKeep.all(),
        /* includeErrors */ keep2.all(),
        linkedDirectories,
        /* sizes */ vec2.all(),
        resolutionTrace,
        /* starts */ sliceIn2,
        /* rootOfStart */ sliceIn3,
        /* rootFileNames */ bufs,
        /* packageCopies */ sliceIn4,
        /* explainedInDiagnostics */ keep3.all(),
        /* globalThisSymbol */ noSymbol,
        /* undefinedSymbol */ noSymbol,
        /* unknownSymbol */ noSymbol,
        /* prototypeSymbol */ noSymbol,
        libsEnd,
        rootsEnd,
        inAliasSymbolLinks.moved(),
        /* noModuleLinks */ emptyIn.moved(),
        atoms3,
        /* ambientModules */ mapIn2.moved(),
        /* patternAugmentations */ mapIn3.moved(),
        /* mergedSymbols */ mapIn4.moved(),
        /* mergedParts */ mapIn5.moved(),
        /* rejectedExports */ setIn2.moved(),
        /* mergedExports */ mapIn6.moved(),
        /* mergedMembers */ mapIn7.moved(),
        /* filesWithRejectedMerges */ setIn3.moved(),
        /* parentsInOtherFiles */ mapIn8.moved(),
        /* packageJsons */ mapIn9.moved(),
        redirectTargets.moved(),
        /* ambientPatterns */ new Vec<[Bytes, Bytes, Sym]>(),
        /* placeholders */ new Vec<[Sym, u32]>(),
        /* clonedLocals */ new Vec<[Sym, u32]>(),
        new Vec<RejectedMerge>(),
        /* augmentationsOfNonModules */ new Vec<Sym>(),
        /* circularAtMerge */ new Vec<[Sym, AliasSymbolLinks]>(),
        new Vec<ExportCollision>(),
        /* resolvedAtMerge */ new Vec<[Sym, AliasSymbolLinks]>(),
        session,
        byPath.moved(),
        codeGraph.moved(),
        hostIsCaseSensitive,
        /* recordsModuleLinks */ false,
        /* hasTypeOnlyStars */ x,
        /* isLinked */ false,
        /* isMerged */ false,
        /* hasSymbolsToCombine */ false,
        /* arraysHaveNumericMembers */ false,
        /* leadsToBunTypes */ false,
      );
      const order = sliceIn<FileId>(files.declarationOrder(starts.all(), summaries2.all()).all());
      files.order = order;
      if (options2.traceResolution as boolean) {
        for (const part of libResolutions.all()) {
          for (const item of part[1].all()) {
            log.push(item);
          }
        }
        files.resolutionTrace = log.all();
      }
      const ranks = allocSliceFillCopy<u32>(files.modules.length, 0xffffffff);
      const filesOrder = files.order;
      for (let rank = 0; rank < filesOrder.length; rank++) {
        const file = filesOrder[rank];
        ranks[file] = rank >>> 0;
      }
      files.ranks = ranks;
      // While this thread merges the symbols, other threads do the work that needs neither the symbols nor this
      // thread.
      const components = GuardedBy2.new<Components | null>(null);
      const findComponents = (): void => {
        const imports = (file: FileId): Pinned<Vec<FileId>> => summaries2.room[file].targets.clone();
        const next = Components.new(order, imports);
        using made = components.lock();
        made.unsynchronizedValue = next;
      };
      const filesAtoms = files.atoms;
      const leftovers = GuardedBy2.new<[Prefetch, Pinned<Resolver>] | null>([prefetch, resolver]);
      const packageTables = GuardedBy2.new<[Pinned<HashbrownMapHashMap<Bytes, Json, typeof OfBytes4>>, Lasting<[Bytes, Bytes][]>] | null>(
        null,
      );
      const endResolution = (): void => {
        using leftovers2 = leftovers.lock();
        const unsynchronizedValue = leftovers2.unsynchronizedValue;
        if (unsynchronizedValue !== null) {
          const resolver = unsynchronizedValue[1];
          const next = Files.packageTables(session, resolver, filesAtoms, summaries2.all());
          using made = packageTables.lock();
          made.unsynchronizedValue = next;
        }
        // Also drops the files that `prefetchFiles` loaded but that aren't in the program.
        leftovers2.unsynchronizedValue = null;
        return;
      };
      const declaring = pinned(new Vec<u32>());
      for (const item of order) {
        if (!summaries2.room[item].declaresGlobals) continue;
        declaring.push(item);
      }
      // The compiler's declarations refer to the installed types, so those come first in `order`.
      const ofCompiler = files.byPath.get(COMPILER_DECLARATIONS_PATH);
      const declaringAll = declaring.all();
      const at = positionFrom(0, declaringAll.length, i => ofCompiler === declaringAll[i]);
      if (at !== null) {
        const libsEnd = partitionPoint(declaring.room, 0, declaring.length, (file: FileId): boolean => summaries2.room[file].isLib);
        const to = at + 1;
        rotate(declaring.room, libsEnd, to, to - libsEnd - 1);
      }
      // A declaration that every file can see can refer to anything its file imports, so every file can reach those
      // files too.
      const isExposed = pinned(vecOf(filled<boolean>(files.modules.length, false)));
      const pending = pinned(declaring.clone());
      for (;;) {
        const file: FileId | null = pending.length > 0 ? pending.pop() : null;
        if (file === null) break;
        const old = isExposed.room[file];
        isExposed.room[file] = true as boolean;
        if (!old) {
          files.modules.room[file].module.module.isClosed = false as boolean;
          const summary = summaries2.room[file];
          pending.add(subarray(summary.targets.room, 0, summary.targetsOfDeclarations));
        }
      }
      steps.end("errors of the program, order of declarations");
      host.parallelWhile(
        2,
        (at: usize): void => {
          [findComponents, endResolution][at]();
        },
        (): void => {
          const lastResort: FileId | null =
            options2.declarationsOfLastResort.length === 0 ? null : files.byPath.get(options2.declarationsOfLastResort.bytes());
          files.merge(host, declaring.all(), lastResort);
        },
      );
      steps.end("merge beside components and tables of packages");
      {
        using made = components.lock();
        const old = made.unsynchronizedValue;
        made.unsynchronizedValue = null;
        files.components = old ?? COMPONENTS_EMPTY;
      }
      // A file comes after what it imports, unless they import each other. An import that adds no file to the program
      // (6142) is an exception, so whatever it leads to can be reached by the check of an earlier file.
      if (!options2.ordersFilesAsListed) {
        for (const file of order) {
          const summary = summaries2.room[file];
          const targets = subarray(summary.targets.room, 0, summary.targetsOfDeclarations);
          for (const target of targets) {
            if (!(
              files.ranks[target] > files.ranks[file] &&
              files.ranks[target] !== 0xffffffff &&
              (target < files.components.ofFile.length ? files.components.ofFile[target] : null) !==
                (file < files.components.ofFile.length ? files.components.ofFile[file] : null)
            ))
              continue;
            pending.push(target);
          }
        }
        for (;;) {
          const file: FileId | null = pending.length > 0 ? pending.pop() : null;
          if (file === null) break;
          const old = isExposed.room[file];
          isExposed.room[file] = true;
          if (!old) {
            files.modules.room[file].module.module.isClosed = false;
            const summary = summaries2.room[file];
            pending.add(subarray(summary.targets.room, 0, summary.targetsOfDeclarations));
          }
        }
      }
      {
        using made = packageTables.lock();
        const old = made.unsynchronizedValue;
        made.unsynchronizedValue = null;
        if (old !== null) {
          const packageJsons = old[0];
          const linkedDirectories: Lasting<[Bytes, Bytes][]> = old[1];
          files.packageJsons.become(packageJsons);
          files.linkedDirectories = linkedDirectories;
        }
      }
      // Owns the resolver's paths. Freed on another thread during `link`.
      resolvingLives = false;
      const resolving2 = GuardedBy2.new_2<Pinned<Session> | null>(resolving);
      let resolving2Lives = true;
      try {
        const freePaths = (given: usize): void => {
          using made = resolving2.lock();
          const old = made.unsynchronizedValue;
          made.unsynchronizedValue = null;
          if (old !== null) old.drop();
          return;
        };
        host.parallelWhile(1, freePaths, (): void => {
          files.link(host);
        });
        steps.end("link");
        // A leaf that nothing checks could as well be absent, and then a file that only such files refer to is one too.
        if (summaries2.all().some(x => x.isUnreadUnlessReached)) {
          const isReached = pinned(vecOf(filled<boolean>(files.modules.length, false)));
          const moduleSummarys = summaries2.all();
          const count = moduleSummarys.length;
          const pending = pinned(new Vec<u32>());
          for (let item = 0; item < count; item++) {
            const moduleSummary = moduleSummarys[item];
            if (!(item === 0 || !moduleSummary.isUnreadUnlessReached)) continue;
            pending.push(item);
          }
          // `link` has found that they are no leaves.
          for (const modulesWithNestedExportCollision of files.modulesWithNestedExportCollisions) {
            pending.push(modulesWithNestedExportCollision.file);
          }
          for (;;) {
            const file: FileId | null = pending.length > 0 ? pending.pop() : null;
            if (file === null) break;
            const old = isReached.room[file];
            isReached.room[file] = true;
            if (!old) pending.add(summaries2.room[file].targets.all());
          }
          const moduleCells = files.modules.all();
          const all = isReached.all();
          const count2 = Math.min(moduleCells.length, all.length);
          for (let i = 0; i < count2; i++) {
            const module = moduleCells[i];
            const isReached = all[i];
            module.module.module.isLeaf ||= !isReached;
          }
        }
        const end = sym_iterator;
        const vec = pinned(new Vec<GlobalType>());
        vec.reserve(end);
        for (let i = 0; i < end; i++) {
          vec.push(files.globalType(i));
        }
        files.globalTypes = vec.all();
        const all: Lasting<u32[]> = [KNOWN_Array, ReadonlyArray];
        let holds: boolean = false;
        for (const item of all) {
          const array = files.globalTypeSymbol(item);
          if (array === null) continue;
          if (
            pinned(files.membersInTable(array))
              .all()
              .some(x => {
                const name = files.atoms.bytes(x[0]);
                return name.length > 0 && isAsciiDigit(name[0]);
              })
          ) {
            holds = true;
            break;
          }
        }
        files.arraysHaveNumericMembers = holds as boolean;
        return files;
      } finally {
        if (resolving2Lives) dropGuardedByOptionSessionMutexMutex(resolving2);
      }
    } finally {
      if (resolvingLives) resolving.drop();
    }
  }

  /**
   * Loads the seeds of `prefetch` and every file that can be predicted from them to be in the
   * program. Each file is loaded as soon as a reference to it is seen. A file's id, and which of
   * two copies of the same package is used, depend on the order in which files refer to each
   * other. `meanwhile` walks the files in that order on the calling thread. It calls
   * `Prefetch.take` for each file, which blocks until the file is loaded.
   *
   * Loader threads never wait for `meanwhile`, and each one exits when there's nothing more to
   * load, so `meanwhile` can't block forever. `meanwhile` calls its argument, any number of
   * times, after `Prefetch.wait` has returned. After that no task here waits for another, so the
   * calling thread releases `WAITS_ACROSS_POOLS`. That lets another load begin.
   *
   * `parseTask.load` parses every copy of a package file, and `collectFiles` drops all but one. Here one copy is
   * parsed, and a copy with the same text reuses that result to find what it refers to from its own location.
   * `Prefetch.takeParse` returns the result for a `Loaded.parse`.
   */
  static prefetchFiles(
    session: Pinned<Session>,
    run: Pinned<Run> | null,
    host: DynHost,
    resolver: Pinned<Resolver>,
    options: Pinned<Options>,
    atoms: Pinned<Interner>,
    build: Pinned<CodeLoadContext> | null,
    prefetch: Prefetch,
    meanwhile: (a: () => void) => void,
  ): void {
    const loader = pinned(new FileLoader(session, run, host, resolver, options, atoms, build, prefetch, /* isCodeFile */ null));
    if (prefetch.isDone()) {
      meanwhile(() => {});
      return;
    }
    const io = host.ioPool();
    const threads = host.threads();
    let poolsLock: Pinned<GuardedBy2<true>> | null = (io !== null ? WAITS_ACROSS_POOLS.lock() : null) as Pinned<GuardedBy2<true>> | null;
    let poolsLockLives = true;
    try {
      const meanwhile2 = (): void => {
        meanwhile(() => {
          const old = poolsLock;
          poolsLock = null;
          if (old !== null) old.drop();
        });
      };
      if (io !== null) {
        threadPoolEachWhile(
          true,
          (given, given2, given3) => {
            loader.load(LoadSteps.Read, false);
          },
          vecOf<true>(filled<true>(threadPoolMaxThreads(), true)).all(),
          () => {
            // Any one of these finishes the load by itself.
            const work = (): void => {
              loader.load(LoadSteps.Process, false);
            };
            if (host.helpersNow() !== null) {
              const step = (): boolean => loader.load(LoadSteps.Process, true);
              runWithCurrentHelpers(host, 0, step, work);
              meanwhile2();
            } else {
              host.parallelWhile(
                threads,
                given => {
                  work();
                },
                meanwhile2,
              );
            }
          },
        );
        return;
      }
      const work = (): void => {
        loader.load(LoadSteps.ReadAndProcess, false);
      };
      if (host.helpersNow() !== null) {
        const step = (): boolean => loader.load(LoadSteps.ReadAndProcess, true);
        runWithCurrentHelpers(host, 0, step, work);
        meanwhile2();
      } else {
        host.parallelWhile(
          threads,
          given => {
            work();
          },
          meanwhile2,
        );
      }
      return;
    } finally {
      if (poolsLockLives) {
        if (poolsLock !== null) poolsLock.drop();
      }
    }
  }

  /**
   * Does everything that depends only on the file's text and on what kind of file it is. The
   * caller that assigns the result to a file also calls `renamePrivateNames`.
   */
  static parseAndBind(
    host: DynHost,
    options: ParseOptions,
    atoms: Pinned<Interner>,
    path: Bytes,
    isLib: boolean,
    specifiesEsm: boolean,
    text: Cow<Bytes, Pinned<Buf>>,
    bindTime: BindTime,
  ): [Pinned<FileInInArena>, Pinned<BoundInInArena>] {
    "use inline";
    return workingOn<[Pinned<FileInInArena>, Pinned<BoundInInArena>]>(Step.Load, path, () =>
      Files.parseThenBind(host, options, atoms, path, isLib, specifiesEsm, text, bindTime),
    );
  }

  static parseThenBind(
    host: DynHost,
    options: ParseOptions,
    atoms: Pinned<Interner>,
    path: Bytes,
    isLib: boolean,
    specifiesEsm: boolean,
    text: Cow<Bytes, Pinned<Buf>>,
    bindTime: BindTime,
  ): [Pinned<FileInInArena>, Pinned<BoundInInArena>] {
    let whole: Pinned<FileInInArena> | null = null;
    if (bindTime === BindTime.WhenReached && !isLib) {
      const hir = host.parseTopLevel(path, cowDeref_U8s(text), atoms, options);
      if (hir !== null) {
        if (hir.hasModuleSyntax) {
          const specifiers = specifiersOfClosedModule(hir);
          if (specifiers !== null) {
            if (!options.keepsComments) hir.comments = [];
            hir.text = text;
            return [hir, BoundInInArena.unboundIn(specifiers)];
          }
        }
        whole = (hir.rareSyntax & LEFT_OUT) === 0 ? hir : null;
      }
    }
    const hir = whole ?? host.parse(path, cowDeref_U8s(text), atoms, options);
    if (!options.keepsComments) hir.comments = [];
    if (!isLib || options.keepsLibraryText) hir.text = text;
    // `isFileProbablyExternalModule`
    if (!hir.hasModuleSyntax && (hir.rareSyntax & IMPORT_META) !== 0) {
      hir.hasModuleSyntax = hir.exprs.some(x => {
        return x.kind.kind === ExprKindTag.ImportMeta;
      });
    }
    // `getExternalModuleIndicator`: the other conditions that make a file without imports or
    // exports a module.
    if (!hir.hasModuleSyntax && hir.kind !== FileKind.Declaration) {
      const hasJsx = hir.exprs.some(x => {
        return (x.kind as ExprKind).kind === ExprKindTag.Jsx;
      });
      // Syntax in the file indicates it: a JSX tag that imports its factory.
      const isIndicatedBySyntax = options.moduleDetection === ModuleDetection.Auto && hasJsx && options.jsxImportsItsFactory;
      // `moduleDetection: force`, `isFileForcedToBeModuleByFormat`: the file itself is the
      // external module indicator.
      const detection = fileInOnlyDeclares(hir) ? options.writtenModuleDetection : options.moduleDetection;
      let isDecreed: boolean;
      switch (detection) {
        case ModuleDetection.Force:
          isDecreed = true;
          break;
        case ModuleDetection.Legacy:
          isDecreed = false;
          break;
        default:
          isDecreed = specifiesEsm || formatByExtension(path) !== ResolutionMode.None;
          break;
      }
      hir.hasModuleSyntax = isIndicatedBySyntax || isDecreed;
      hir.isForcedModule = !isIndicatedBySyntax && isDecreed;
      const written = options.writtenModuleDetection;
      const importsJsxFactory = written === ModuleDetection.Auto && hasJsx && options.jsxImportsItsFactory;
      let isScriptForProject: boolean = hir.isForcedModule && !importsJsxFactory;
      if (isScriptForProject) {
        let holds: boolean;
        switch (written) {
          case ModuleDetection.Force:
            holds = true;
            break;
          case ModuleDetection.Legacy:
            holds = false;
            break;
          default:
            holds = specifiesEsm || formatByExtension(path) !== ResolutionMode.None;
            break;
        }
        isScriptForProject = !holds;
      }
      hir.isScriptForProject = isScriptForProject;
      hir.isScriptWithCode = hir.isScriptForProject && fileInDeclaresBesideCode(hir);
    }
    if (bindTime === BindTime.WhenReached) {
      const specifiers = specifiersOfClosedModule(hir);
      if (specifiers !== null) return [hir, BoundInInArena.unboundIn(specifiers)];
    }
    const bound = Files.bindParsed(host, options, atoms, path, hir);
    bound.isBoundInPart = bindTime === BindTime.PartNow;
    return [hir, bound];
  }

  static bindParsed(
    host: DynHost,
    options: ParseOptions,
    atoms: Pinned<Interner>,
    path: Bytes,
    hir: Pinned<FileInInArena>,
  ): Pinned<BoundInInArena> {
    const bound = bind(hir, options.bind, new AtomInternerAsIntern(atoms));
    if (!bound.ranOutOfStack) return bound;
    // The same result as when the parser runs out of stack: an empty HIR, which `checkFile` reports as not fully checked.
    const old = hir.text;
    hir.text = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
    const base = host.parse(path, NOTHING, atoms, options);
    hir.become(
      new FileInInArena(
        base.exprs,
        base.stmts,
        base.types,
        base.fns,
        base.members,
        base.kind,
        base.isJs,
        base.isFlow,
        base.checkDirective,
        base.isForcedModule,
        base.isScriptForProject,
        base.isScriptWithCode,
        base.runsBesideLoader,
        base.unknownImportsOfTexts,
        base.importedRequires,
        base.placesOfImportedRequires,
        base.importedConstants,
        base.textsOfDataFiles,
        base.importedFileChangers,
        base.textsOfOtherFiles,
        base.exportsThatOthersTouch,
        base.textsWrittenByLoader,
        base.functionsWrittenByLoader,
        base.replacedEvaluations,
        base.knownEvaluations,
        base.settledEvals,
        base.copiedFactories,
        hir.hasModuleSyntax,
        /* hasErrors */ true,
        /* ranOutOfStack */ true,
        base.decorators,
        base.legacyDecorators,
        base.mayBindAParameterTwice,
        base.rareSyntax,
        base.diagnostics,
        /* hasParseDiagnostics */ true,
        base.syntaxErrors,
        base.errorPos,
        hir.sourceLen,
        /* text */ old,
        base.body,
        base.references,
        base.commentDirectives,
        base.ignoreComments,
        base.comments,
        base.mentioned,
        base.withBodies,
        base.detachedSemicolons,
        base.bodyStarts,
        base.afterSkipped,
        base.modifiersOfParams,
        base.modifiersOfStmts,
        base.modifiersOfProps,
        base.unclosedLiterals,
        base.strayDecorators,
        base.specifierUses,
        base.deferredImportCalls,
        base.importCallTypeArgs,
        base.importAttributes,
        base.specifierExpressions,
        base.exportsFromExpressions,
        base.parens,
        base.nonNullEnds,
        base.farNames,
        base.taggedTemplates,
        base.jsxExpressions,
        base.jsxPragmas.copy(),
        base.jsdocComments,
        base.jsdocAsterisks,
        base.jsdocHosts,
        base.jsdocTypes,
        base.jsdocModifiers,
        base.jsdocMemberComments,
        base.jsdocParamErrors,
        base.functionsWithParamTags,
        base.unmatchedAugmentsTags,
        base.ids,
        base.numbers,
        base.pats,
        base.patProps,
        base.patElems,
        base.params,
        base.typeParams,
        base.classes,
        base.interfaces,
        base.aliases,
        base.enums,
        base.enumMembers,
        base.modules,
        base.props,
        base.varDecls,
        base.calls,
        base.cases,
        base.jsx,
        base.imports,
        base.importSpecs,
        base.importEquals,
        base.exports,
        base.exportSpecs,
        base.tupleElems,
        base.mapped,
        base.modifiers,
        base.names,
        base.bases.slice(),
        base.lazy.moved(),
        base.keywordIdentifierPositions,
        base.exprFlags,
        base.templateParts,
        base.templatePartStarts,
        base.jsxAttributeTexts,
        base.exportStarAttributes,
        base.bigintNames,
        base.isStrict,
        base.isStrictBySyntax,
      ),
    );
    return bind(hir, options.bind, new AtomInternerAsIntern(atoms));
  }

  /** `BindTime.WhenReached`, `BindTime.PartNow`: a file that is read refers to the module. */
  static bindReached(
    session: Pinned<Session>,
    run: Pinned<Run> | null,
    host: DynHost,
    options: ParseOptions,
    atoms: Pinned<Interner>,
    module: Pinned<ModuleWithTrees>,
  ): void {
    const path = module.module.path.pretty;
    const specifiesEsm = module.module.specifiesEsm;
    const trees = module.trees;
    if (trees.bound.isBoundInPart && run !== null && run.hasFile(host, path)) {
      const key = pinned(
        new ParseKey(options, host.scriptKind(path), /* isLib */ false, specifiesEsm, host.origin(path), /* isPart */ false),
      );
      const parse = run.parse(host, path, key, null);
      module.setTrees(fileInShare(parse.hir, session), parse.bound.share());
      return;
    }
    // A module that waits has given up its tree, and its text unless other programs share it.
    const x = trees.bound.isBoundInPart || cowDeref_U8s(trees.hir.text).length === 0;
    let text: Cow<Bytes, Pinned<Buf>>;
    if (x) {
      text = host.readSource(path);
    } else {
      const old = trees.hir.text;
      trees.hir.text = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
      text = old;
    }
    const [hir, bound]: [Pinned<FileInInArena>, Pinned<BoundInInArena>] = Files.parseAndBind(
      host,
      options,
      atoms,
      path,
      false,
      specifiesEsm,
      text,
      BindTime.Now,
    );
    renamePrivateNames(hir, bound, atoms, path);
    module.setTrees(hir, bound);
  }

  /**
   * Sets `hir` and `bound` of `module`, the copy of a package file that's in the program. If `parse`
   * is `null`, another file took `prefetchFiles`'s parse, so the file is read and parsed again. `arena`
   * must belong to the calling thread.
   */
  static setParse(
    host: DynHost,
    options: Pinned<Options>,
    atoms: Pinned<Interner>,
    module: Pinned<ModuleWithTrees>,
    parse: Parse | null,
  ): void {
    const path = module.module.path.pretty;
    let parse2: Parse;
    if (parse !== null) {
      parse2 = parse;
    } else {
      const [hir, bound]: [Pinned<FileInInArena>, Pinned<BoundInInArena>] = Files.parseAndBind(
        host,
        options.forParsing(),
        atoms,
        path,
        false,
        module.module.specifiesEsm,
        host.readSource(path),
        BindTime.Now,
      );
      parse2 = new Parse(hir, bound, false);
    }
    // A parse from the run already went through `renamePrivateNames`, with the path of the copy that was parsed.
    // No other module has that path.
    if (!parse2.isShared) renamePrivateNames(parse2.hir, parse2.bound, atoms, path);
    module.setTrees(parse2.hir.moved(), parse2.bound.moved());
  }

  /** Builds `Files.packageJsons` and `Files.linkedDirectories` in the calling thread's arena. */
  static packageTables(
    session: Pinned<Session>,
    resolver: Pinned<Resolver>,
    atoms: Pinned<Interner>,
    summaries: Lasting<ModuleSummary[]>,
  ): [Pinned<HashbrownMapHashMap<Bytes, Json, typeof OfBytes4>>, Lasting<[Bytes, Bytes][]>] {
    const packageJsons = pinned(HashMapHashMap.default2<Bytes, Json, typeof OfBytes4>(OfBytes4));
    let previousScope: SemaAtom = ATOM_NONE;
    for (const summary of summaries) {
      const path = summary.fileName;
      if (contains(path, letters("/node_modules/"))) {
        const modulePathParts = nodeModulePathParts(path);
        if (modulePathParts !== null) {
          const end = modulePathParts[2];
          if (!packageJsons.has(cut(path, 0, end))) {
            const json = resolver.packageJson(cut(path, 0, end));
            if (json !== null) packageJsons.insert(cut(path, 0, end), json);
          }
        }
      }
      const scope = summary.packageJsonDirectory;
      if (atomIsSome(scope)) {
        const old = previousScope;
        previousScope = scope;
        if (scope !== old) {
          const directory = atoms.bytes(scope);
          if (!packageJsons.has(directory)) {
            const json = resolver.packageJson(directory);
            if (json !== null) packageJsons.insert(sliceIn_U8(directory), json);
          }
        }
      }
    }
    let linkedDirectories: Lasting<[Bytes, Bytes][]> = [];
    const all = pinned(new Vec<Bytes>());
    for (const summary of summaries) {
      if (!summary.mayBeEmitted) continue;
      all.push(summary.fileName);
    }
    const found = pinned(resolver.linkedDirectories(all.all()));
    if (found.length !== 0) {
      const bufs = found.all();
      const vec = pinned(new Vec<[Bytes, Bytes]>());
      vec.reserve(bufs.length);
      for (const [real, link] of bufs) vec.push([sliceIn_U8(real.bytes()), sliceIn_U8(link.bytes())]);
      linkedDirectories = vec.all();
    }
    for (const [, link] of linkedDirectories) {
      if (!packageJsons.has(link)) {
        const json = resolver.packageJson(link);
        if (json !== null) packageJsons.insert(link, json);
      }
    }
    const iterator = pinned(packageJsons.intoIter());
    const directories = pinned(new Vec<Bytes>());
    const jsons = pinned(new Vec<Json>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      directories.push(next[0]);
      jsons.push(next[1]);
    }
    const sessionKeep = jsons.all();
    const packageJsons2 = pinned(mapIn<Bytes, Json, typeof OfBytes4>(OfBytes4));
    const bytess = directories.all();
    const count = Math.min(bytess.length, sessionKeep.length);
    for (let i = 0; i < count; i++) {
      const k = bytess[i];
      const v = sessionKeep[i];
      packageJsons2.insert(k, v);
    }
    return [packageJsons2, linkedDirectories];
  }

  /** Frees the HIR of `file`, which `isLeaf` or `isReadByEveryTask`. Its text is retained for the report. */
  freeTree(file: FileId): void {
    const cell = this.modules.room[file];
    const trees = cell.module.trees;
    // The load has left a stub of a module that was never bound.
    if (trees.bound.symbols.len() > 0 || trees.hir.stmts.length !== 0) {
      if (fileInOwnsItsLists(trees.hir)) fileInClearCaches(trees.hir);
      trees.hir.become(stubOf(trees.hir));
      trees.bound.become(BoundInInArena.emptyIn());
    }
    trees.transientSymbols.length = 0;
  }

  /** Frees most of the HIR and of the binder's tables of every file. What is small waits for the end of the session. */
  freeLongLists(index: usize): void {
    filesForgetWhatWent(this, index);
    const trees = this.modules.room[index].module.trees;
    if (fileInOwnsItsLists(trees.hir)) fileInClearCaches(trees.hir);
    fileInFreeLongLists(trees.hir);
    trees.bound.freeLongLists();
  }

  /** The load of a build leaves the text of a source file that no code loads with the file. */
  settleText(file: FileId, isRead: boolean): void {
    const trees = this.modules.room[file].module.trees;
    if (isRead) {
      const ref = new Ref<Cow<Bytes, Pinned<Buf>>>(trees.hir.text);
      keepList_U8(this.session, ref);
      trees.hir.text = ref.value;
      return;
    }
    trees.hir.text = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
  }

  /** `arena`: the calling thread's arena in `session`. `text`: `null` if the file hasn't been read yet. */
  static loadOne(
    session: Pinned<Session>,
    run: Pinned<Run> | null,
    host: DynHost,
    resolver: Pinned<Resolver>,
    options: Pinned<Options>,
    atoms: Pinned<Interner>,
    path: Bytes,
    isLib: boolean,
    text: Cow<Bytes, Pinned<Buf>> | null,
    build: Pinned<CodeLoadContext> | null,
    resolveAhead: (a: Lasting<[SemaAtom, ResolutionMode, boolean][]>) => void,
  ): Loaded {
    const specifiesEsm = Files.specifiesEsm(resolver, options, path, isLib);
    const forParsing = build !== null ? build.typesFileParseOptions(path) : options.forParsing();
    const isPart = isReadInPart(host, build !== null, path);
    const prepared = preparedLibrary(session, host, atoms, path, isLib, forParsing);
    let parse: Parse;
    if (prepared !== null) parse = prepared;
    else if (run !== null && run.hasFile(host, path)) {
      const key = pinned(new ParseKey(/* options */ forParsing, host.scriptKind(path), isLib, specifiesEsm, host.origin(path), isPart));
      const runParse = run.parse(host, path, key, text);
      parse = new Parse(fileInShare(runParse.hir, session), runParse.bound.share(), true);
    } else {
      const text2 = text ?? readTypesFile(host, isPart, path);
      const [hir, bound]: [Pinned<FileInInArena>, Pinned<BoundInInArena>] = Files.parseAndBind(
        host,
        forParsing,
        atoms,
        path,
        isLib,
        specifiesEsm,
        text2,
        isPart ? BindTime.PartNow : bindTimeOfTypesFile(build !== null),
      );
      if (!bound.isUnbound) renamePrivateNames(hir, bound, atoms, path);
      parse = new Parse(hir, bound, false);
    }
    const waitsAlone = parse.bound.isUnbound && !parse.isShared;
    const loaded = pinned(Files.loadParsed(host, resolver, options, atoms, path, isLib, specifiesEsm, parse, [build, null], resolveAhead));
    // A project lists far more files than a program reads, and the load holds them all until the last is in.
    // `bindReached` reads a module that waits again, so what is left of one does not grow with its text.
    if (waitsAlone) {
      const hir = loaded.module.trees.hir;
      if (fileInOwnsItsLists(hir)) fileInClearCaches(hir);
      fileInFreeLongLists(hir);
      hir.text = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
    }
    return loaded.moved();
  }

  /**
   * `parseTask.load`: a library is given `SourceFileMetaData{ImpliedNodeFormat: CommonJS}`,
   * whatever `package.json` is above it.
   * `GetImpliedNodeFormatForFile`: a JSON file is neither kind of module, regardless of its
   * package.
   */
  static specifiesEsm(resolver: Pinned<Resolver>, options: Pinned<Options>, path: Bytes, isLib: boolean): boolean {
    "use inline";
    return (
      !isLib &&
      !endsWithText(path, ".json") &&
      (options.resolvesLikeNode || contains(path, letters("/node_modules/"))) &&
      resolver.isEcmascriptModule(path)
    );
  }

  /**
   * Does everything that depends on where the file is. With `Err`, the returned module has no
   * `hir` and `bound`. `resolveAhead`: called with the module names before they're resolved one
   * by one. It may resolve them.
   */
  static loadParsed(
    host: DynHost,
    resolver: Pinned<Resolver>,
    options: Pinned<Options>,
    atoms: Pinned<Interner>,
    path: Bytes,
    isLib: boolean,
    specifiesEsm: boolean,
    parsed: Parse | ThrownParse,
    given: [Pinned<CodeLoadContext> | null, Pinned<LoadedCode> | null],
    resolveAhead: (a: Lasting<[SemaAtom, ResolutionMode, boolean][]>) => void,
  ): Loaded {
    const [build, code] = given;
    const hir = !(parsed instanceof ThrownParse) ? parsed.hir : parsed instanceof ThrownParse ? parsed.error.hir : unreachable();
    const bound = !(parsed instanceof ThrownParse) ? parsed.bound : parsed instanceof ThrownParse ? parsed.error.bound : unreachable();
    const role = fileRoleOfTree(hir);
    const isEsm = options.resolvesLikeNode && specifiesEsm;
    const holds = !isLib && (options.module === ModuleKind.Node16 || options.module === ModuleKind.Node18);
    let packageJsonWithoutType: SemaAtom;
    if (holds) {
      const packageJsonWithoutType2 = resolver.packageJsonWithoutType(path);
      packageJsonWithoutType = packageJsonWithoutType2 !== null ? atoms.intern(packageJsonWithoutType2.bytes()) : ATOM_NONE;
    } else {
      packageJsonWithoutType = ATOM_NONE;
    }
    // `optionsForFile`. Program-wide diagnostics still use the options of the program.
    const [resolver2, from] = resolver.redirectForResolution(path);
    const options2 = resolver2.options;
    const optionsRedirectForResolution = options.referencedOptions.all().find(item => item === options2) ?? null;
    const question = new TypesQuestion(resolver2, from, optionsRedirectForResolution);
    const typesQuestion = build !== null ? build.typesQuestion(role, path, code, question) : question;
    const typesQuestionResolver = typesQuestion.resolver;
    const typesQuestionFrom = typesQuestion.from;
    const redirectForResolution = typesQuestion.project;
    const typesQuestionResolverOptions = typesQuestionResolver.options;
    const impliedFormat = impliedNodeFormatForEmit(resolver, path, isLib, typesQuestionResolverOptions.module);
    const defaultMode = typesQuestionResolverOptions.defaultMode(impliedFormat);
    const rooms = RoomsForSpecifiers.take();
    const { visited, moduleNames, keyedNames, usesBySpecifier, specifiersToResolve } = rooms;
    if (hir.specifierUses.length !== 0) moduleReferences(hir, visited);
    const extensionlessImports = pinned(new Vec<[u32, Bytes | null]>());
    // `moduleNames`, each with the mode it is resolved in, and whether it is a synthetic import
    // or one of `file.Imports()`: a module augmentation adds no file to the program.
    if (importsHelpers(typesQuestionResolverOptions, hir)) moduleNames.push([tslib, defaultMode, true]);
    // Interned whether or not it resolves: the checker passes it to `moduleOfSpecifier`,
    // which only accepts published atoms.
    const runtime = jsxRuntimeOf(typesQuestionResolverOptions, hir, atoms);
    const runtime2: [SemaAtom, Pinned<Buf>] | null = runtime !== null ? [atoms.intern(runtime.bytes()), runtime] : null;
    // Only a file that can contain JSX tags, according to its file name, imports their runtime.
    const runtime3: [SemaAtom, Pinned<Buf>] | null = runtime2 !== null && isJsxFileName(path) ? runtime2 : null;
    // Each entry of `moduleNames` is resolved, even one that repeats another.
    const typesTracer = pinned(new Records<DiagAndArgs>());
    const tracer = pinned(new Records<DiagAndArgs>());
    if (options.traceResolution) {
      if (importsHelpers(typesQuestionResolverOptions, hir))
        typesQuestionResolver.resolveModuleNameTraced(letters("tslib"), typesQuestionFrom, defaultMode, tracer);
      if (runtime3 !== null) {
        const runtime = runtime3[1];
        const name = runtime.bytes();
        if (name.length !== 0) typesQuestionResolver.resolveModuleNameTraced(name, typesQuestionFrom, defaultMode, tracer);
      }
      const specifierUses = hir.specifierUses;
      const statements = pinned(new Vec<SpecifierUse>());
      for (const specifierUse of specifierUses) {
        if (specifierKindIsDynamic(specifierUse.kind)) continue;
        statements.push(specifierUse);
      }
      sharedSortByKey(statements.all(), u => u.pos, u32Cmp);
      const statementsSpecifierUses = statements.all();
      const imports = dynamicImports(hir).all();
      for (const u of statementsSpecifierUses) {
        if (!isAmongImports(visited.all(), atoms, u)) continue;
        const mode = modeForUsageLocation(typesQuestionResolverOptions, defaultMode, u);
        const name = atoms.bytes(u.spec);
        if (name.length !== 0) typesQuestionResolver.resolveModuleNameTraced(name, typesQuestionFrom, mode, tracer);
      }
      for (const u of imports) {
        if (!isAmongImports(visited.all(), atoms, u)) continue;
        const mode = modeForUsageLocation(typesQuestionResolverOptions, defaultMode, u);
        const name = atoms.bytes(u.spec);
        if (name.length !== 0) typesQuestionResolver.resolveModuleNameTraced(name, typesQuestionFrom, mode, tracer);
      }
      // `getModuleNames`: nothing is resolved for `declare global`.
      for (const augmentation of moduleAugmentations(hir, atoms).all()) {
        const list = hir.modules;
        const moduleName: ModuleName = (list !== null ? list.all() : [])[augmentation].name;
        if (moduleName.kind === ModuleNameKind.String) {
          const name = moduleName.value;
          const atomsName = atoms.bytes(name);
          if (atomsName.length !== 0) typesQuestionResolver.resolveModuleNameTraced(atomsName, typesQuestionFrom, defaultMode, tracer);
        }
      }
    }
    const extensionlessImport = (spec: SemaAtom): [SemaAtom, Bytes | null] | null => {
      // `isExtensionlessRelativePathImport`, with the answer of `getSuggestedImportExtension`.
      const text = atoms.bytes(spec);
      if (!typesQuestionResolverOptions.resolvesLikeNode || !pathIsRelative(text) || containsChar(getBaseFileName(text), ch(".")))
        return null;
      const stem = pinned(join(parentDirectory(path), text));
      const forTsx: Bytes = typesQuestionResolverOptions.jsx === JsxEmit.Preserve ? letters(".jsx") : letters(".js");
      const bytess: Lasting<[Bytes, Bytes][]> = [
        [letters(".mts"), letters(".mjs")],
        [letters(".ts"), letters(".js")],
        [letters(".cts"), letters(".cjs")],
        [letters(".mjs"), letters(".mjs")],
        [letters(".js"), letters(".js")],
        [letters(".cjs"), letters(".cjs")],
        [letters(".tsx"), forTsx],
        [letters(".jsx"), letters(".jsx")],
        [letters(".json"), letters(".json")],
      ];
      const bytes: [Bytes, Bytes] | null =
        bytess.find(([e]) => {
          return host.isFile(concat(stem.bytes(), e).bytes());
        }) ?? null;
      return [spec, bytes !== null ? bytes[1] : null];
    };
    if (runtime3 !== null) {
      const spec = runtime3[0];
      const atom = extensionlessImport(spec);
      if (atom !== null) extensionlessImports.push(atom);
      moduleNames.push([spec, defaultMode, true]);
    }
    // `file.Imports()`, then `file.ModuleAugmentations`, each with its sort key in that order.
    // The specifiers of statements come before those of `import()`, the call and the type.
    // Groups the uses by specifier, each group in the order of `specifierUses`. A barrel file has thousands of
    // specifiers, so a scan of all uses for each one is quadratic.
    const specifierUses = hir.specifierUses;
    usesBySpecifier.reserve(specifierUses.length);
    for (let i = 0; i < specifierUses.length; i++) usesBySpecifier.push([specifierUses[i].spec, i >>> 0]);
    sharedSortUnstable3<u32, u32>(usesBySpecifier.all());
    // `collectModuleReferences`: of the imports in the body of a `declare module "m"` in a
    // script, only non-relative specifiers are resolved.
    const list = bound.ambientSpecifiers;
    const all: Lasting<u32[]> = list !== null ? list.all() : [];
    const specifiers = bound.specifiers;
    const boundList = bound.moduleAugmentations;
    const all2: Lasting<u32[]> = boundList !== null ? boundList.all() : [];
    for (const item of all) {
      if (isRelative(atoms.bytes(item))) continue;
      specifiersToResolve.push(item);
    }
    for (const specifier of specifiers) specifiersToResolve.push(specifier);
    for (const item of all2) specifiersToResolve.push(item);
    for (const spec of specifiersToResolve.all()) {
      const atom = extensionlessImport(spec);
      if (atom !== null) extensionlessImports.push(atom);
      // It's resolved in each mode that one of `file.Imports()` requests. Each mode is paired
      // with the sort key of its first use.
      const modes: Lasting<[ResolutionMode, [boolean, u32]][]> = [
        [defaultMode, AFTER_IMPORTS],
        [defaultMode, AFTER_IMPORTS],
        [defaultMode, AFTER_IMPORTS],
      ];
      let count: usize = 0;
      const from2 = partitionPoint(usesBySpecifier.room, 0, usesBySpecifier.length, it => it[0] < spec);
      for (let i = from2; i < usesBySpecifier.length; i++) {
        const item = usesBySpecifier.room[i];
        if (item[0] !== spec) break;
        const u = hir.specifierUses[item[1]];
        if (!isAmongImports(visited.all(), atoms, u)) continue;
        const mode = modeForUsageLocation(typesQuestionResolverOptions, defaultMode, u);
        const sortKey = specifierKindIsDynamic(u.kind);
        const sortKey2 = u.pos;
        let one: One<[ResolutionMode, [boolean, u32]]> | null = null;
        for (let i2 = 0; i2 < count; i2++) {
          if (modes[i2][0] === mode) {
            one = oneOf<[ResolutionMode, [boolean, u32]]>(modes, i2);
            break;
          }
        }
        if (one !== null) {
          const x = one[0][1];
          const [x2, x3] = x;
          one[0] = [one[0][0], (bitOf(sortKey) - bitOf(x2) || orderOf(sortKey2, x3)) < 0 ? [sortKey, sortKey2] : x];
        } else {
          modes[count] = [mode, [sortKey, sortKey2]];
          count++;
        }
      }
      const imported = count;
      // A module augmentation resolves the module the way the file itself would, regardless
      // of other uses of the specifier. It doesn't add the file to the program.
      const list = bound.ambientModules;
      const all: Lasting<[u32, u32, boolean][]> = list !== null ? list.all() : [];
      const isModuleName = all.some(x => x[0] === spec);
      if (count === 0 || (isModuleName && fileInIsModuleFor(hir, { kind: ModuleNameKind.String, value: spec }))) {
        if (!anyFrom(0, count, i => modes[i][0] === defaultMode)) {
          modes[count] = [defaultMode, AFTER_IMPORTS];
          count++;
        }
      }
      for (let i = 0; i < count; i++) {
        const [mode, sortKey] = modes[i];
        keyedNames.push([sortKey, [spec, mode, i < imported || !isModuleName]]);
      }
    }
    if (
      !allFrom(1, keyedNames.length, i => {
        const pair = keyedNames.room[i - 1][0];
        const keyedNamesPair = keyedNames.room[i][0];
        const x = pair[0];
        const keyedNamesPairX = keyedNamesPair[0];
        const pairX = pair[1];
        const x2 = keyedNamesPair[1];
        return (bitOf(x) - bitOf(keyedNamesPairX) || orderOf(pairX, x2)) <= 0;
      })
    ) {
      sharedSortByKey<[[boolean, u32], [SemaAtom, ResolutionMode, boolean]], [boolean, u32]>(
        keyedNames.all(),
        name => name[0],
        boolAndU32CmpOrd2,
      );
    }
    for (const keyedName of keyedNames.all()) moduleNames.push(keyedName[1]);
    // An inferred file that runs sees what it runs with.
    const answersFromCode = code !== null && code.answerTypesFromCode(role, moduleNames.all());
    if (answersFromCode) {
      moduleNames.retain(([spec]) => {
        const from2 = partitionPoint(usesBySpecifier.room, 0, usesBySpecifier.length, it => it[0] < spec);
        const vec = pinned(new Vec<SpecifierUse>());
        for (let i = from2; i < usesBySpecifier.length; i++) {
          const item = usesBySpecifier.room[i];
          if (item[0] !== spec) break;
          vec.push(hir.specifierUses[item[1]]);
        }
        let uses: Lasting<SpecifierUse[]> = vec.all();
        if (uses.length === 0) return false;
        let holds: boolean = true;
        for (;;) {
          const left = uses;
          if (left.length === 0) break;
          uses = subarray(left, 1);
          if (!fileInIsInJsdoc(hir, left[0].pos)) {
            holds = false;
            break;
          }
        }
        return holds;
      });
      extensionlessImports.length = 0;
    }
    resolveAhead(moduleNames.all());
    const imports = pinned(new Records<Resolution>());
    if (moduleNames.length > 0) imports.reserveExactly(moduleNames.length);
    const untypedImports = pinned(new Vec<[u32, ResolutionMode]>());
    const untypedImportFiles = pinned(new Vec<[u32, u32 | null]>());
    const untypedImportAlternates = pinned(new Vec<[u32, ResolutionMode, u32]>());
    const resolvedPackages = pinned(new Vec<[u32, boolean]>());
    const jsxImports = pinned(new Vec<[u32, ResolutionMode, u32]>());
    const jsonImports = pinned(new Vec<[u32, ResolutionMode, u32]>());
    const arbitraryExtensionImports = pinned(new Vec<[u32, ResolutionMode]>());
    const arbitraryExtensionFiles = pinned(new Vec<u32>());
    const tsExtensionImports = pinned(new Vec<[u32, ResolutionMode]>());
    const projectReferenceImports = pinned(new Vec<[u32, ResolutionMode]>());
    const unbuiltImports = pinned(new Vec<[u32, ResolutionMode, u32, u32]>());
    const redirectedImports = pinned(new Vec<[u32, ResolutionMode, u32]>());
    const resolutionModes = moduleNames.all();
    for (const [spec, mode, isImport] of resolutionModes) {
      const text = atoms.bytes(spec);
      if (text.length === 0) continue;
      if (build !== null && code !== null && code.answerTypesFromDataLoader(build.host, spec, mode)) continue;
      const resolved = typesQuestionResolver.resolveModuleName(text, typesQuestionFrom, mode);
      // In a build: `bun check` resolves with the options of the program in every file, and a build reports no error that it does not.
      let resolved2: Pinned<ResolvedModule> | null;
      if (resolved !== null) {
        resolved2 = resolved;
      } else {
        const f = (): Pinned<ResolvedModule> | null => {
          const isGoverned = build !== null && typesQuestionResolver !== resolver;
          if (!isGoverned) return null;
          return resolver.resolveModuleName(text, typesQuestionFrom, mode);
        };
        resolved2 = f();
      }
      if (resolved2 === null) {
        if (code !== null) code.answerTypesFromNamedLoader(spec, mode);
        continue;
      }
      const resolved3 = resolved2 as Pinned<ResolvedModule>;
      const path = resolved3.fileName;
      if (!isSame(resolved3.resolvedFileName, path)) redirectedImports.push([spec, mode, atoms.intern(resolved3.resolvedFileName)]);
      const id = resolved3.packageId;
      if (id !== null) {
        const package_ = atoms.intern(id.name);
        const package2 = endsWithText(path, ".d.ts");
        if (!resolvedPackages.all().some(other => other[0] === package_ && other[1] === package2))
          resolvedPackages.push([package_, package2]);
      }
      if (resolved3.usingTsExtension) tsExtensionImports.push([spec, mode]);
      if (resolved3.isProjectReferenceRedirect) projectReferenceImports.push([spec, mode]);
      const extension = extensionOf(host, resolved3);
      const isJavascript = extension === Extension.Js || extension === Extension.Jsx;
      // `!resolutionExtensionIsTSOrJson(Extension)`
      if (isJavascript) {
        untypedImports.push([spec, mode]);
        const types = resolved3.alternateResult;
        if (types !== null) untypedImportAlternates.push([spec, mode, atoms.intern(types)]);
        const packageId = resolved3.packageId;
        const package_: SemaAtom | null = packageId !== null ? atoms.intern(packageId.name) : null;
        untypedImportFiles.push([atoms.intern(path), package_]);
      }
      // `resolveExternalModule` uses the program's options.
      const diagnostic = getResolutionDiagnostic(options, extension, hir);
      if (diagnostic !== null && diagnostic === 6142) {
        jsxImports.push([spec, mode, atoms.intern(path)]);
      } else if (diagnostic !== null && diagnostic === 7042) {
        jsonImports.push([spec, mode, atoms.intern(path)]);
      } else if (diagnostic !== null && diagnostic === 6263) {
        arbitraryExtensionImports.push([spec, mode]);
        arbitraryExtensionFiles.push(atoms.intern(resolved3.resolvedFileName));
      }
      // "Don't treat redirected files as JS files."
      const isJsFile = isJavascript && !options.isSourceOfReferencedProject(path);
      const shouldAddFile =
        isImport &&
        getResolutionDiagnostic(typesQuestionResolverOptions, extension, hir) === null &&
        !typesQuestionResolverOptions.noResolve &&
        !(
          options.importsOfSourcesAddNoFile &&
          hir.kind !== FileKind.Declaration &&
          !(resolved3.isExternalLibraryImport && isDeclarationFileName(path))
        ) &&
        !(isJsFile && !typesQuestionResolverOptions.allowJs);
      // `parseTask.load`: the declaration file is read in place of a source of a referenced
      // project. Any other file needs an extension that the program supports.
      const redirect = options.parseFileRedirect(path);
      if (redirect !== null) {
        const source = atoms.intern(path);
        unbuiltImports.push([spec, mode, atoms.intern(redirect), source]);
      }
      let unsupportedExtension: u32 | null;
      if (shouldAddFile && redirect === null) {
        const extensionError = unsupportedExtensionError(options, path, host.isCaseSensitive());
        unsupportedExtension = extensionError !== null && host.scriptKind(path) === null ? extensionError : null;
      } else {
        unsupportedExtension = null;
      }
      let unsupportedExtension2: UnsupportedExtension | null;
      if (unsupportedExtension !== null) {
        const specifierUses = hir.specifierUses;
        let best: SpecifierUse | null = null;
        let top: u32 | null = null;
        for (const specifierUse of specifierUses) {
          if (!(specifierUse.spec === spec && modeForUsageLocation(typesQuestionResolverOptions, defaultMode, specifierUse) === mode))
            continue;
          const key = specifierUse.pos;
          if (top === null || orderOf(key, top) < 0) {
            best = specifierUse;
            top = key;
          }
        }
        const span: [u32, u32] | null = best !== null ? [best.pos, endOfStringLiteral(cowDeref_U8s(hir.text), best.pos)] : null;
        unsupportedExtension2 = new UnsupportedExtension(unsupportedExtension, span);
      } else {
        unsupportedExtension2 = null;
      }
      // The file that runs stands for its other names.
      const inProgram: Bytes = code !== null && redirect === null ? code.programPath(host, [spec, mode], path) : path;
      if (!isSame(inProgram, path) && isSame(resolved3.resolvedFileName, path)) redirectedImports.push([spec, mode, atoms.intern(path)]);
      const bytes: Bytes = redirect !== null ? typesQuestionResolver.keep(redirect) : inProgram;
      const x = shouldAddFile && (redirect === null || host.isFile(redirect));
      const packageId = resolved3.packageId;
      imports.push(
        new Resolution(
          spec,
          mode,
          /* path */ bytes,
          NOT_NUMBERED,
          /* shouldAddFile */ x,
          /* increasesDepth */ resolved3.isExternalLibraryImport,
          packageId !== null && redirect === null ? packageId : null,
          /* isImportable */ diagnostic === null || (diagnostic !== null && diagnostic === 6142),
          unsupportedExtension2,
        ),
      );
    }
    // They are processed by kind: paths, then types, then libraries.
    const references = pinned(new Vec<[Bytes, boolean, boolean, PackageId | null]>());
    const types = pinned(new Vec<[Bytes, boolean, boolean, PackageId | null]>());
    const libs = pinned(new Vec<[Bytes, boolean, boolean, PackageId | null]>());
    const missingReferences = pinned(new Vec<[u32, u32]>());
    const unsupportedLibs = pinned(new Vec<[u32, u32, Bytes, u32]>());
    const list2 = hir.references;
    const referenceKinds: Lasting<[ReferenceKind, u32, u32, ResolutionMode][]> = list2 !== null ? list2.all() : [];
    for (const referenceKind of referenceKinds) {
      if (answersFromCode) continue;
      const [kind, value, pos, mode] = referenceKind;
      // `noResolve`: only library references are still processed.
      if (options.noResolve && (kind === ReferenceKind.Path || kind === ReferenceKind.Types)) continue;
      const referenceText = atoms.bytes(value);
      switch (kind as ReferenceKind) {
        case ReferenceKind.Path: {
          const written = pinned(referencedPath(referenceText, path));
          const file = referencedFile(host, options, written.bytes(), path);
          if (!(file instanceof ThrownU32)) {
            const pinned2 = file as Pinned<Buf>;
            const output = options.parseFileRedirect(pinned2.bytes());
            if (output !== null && host.isFile(output)) references.push([typesQuestionResolver.keep(output), false, false, null]);
            else if (output === null) references.push([typesQuestionResolver.keep(pinned2.bytes()), false, false, null]);
          } else {
            const code = file.error;
            missingReferences.push([pos, code]);
          }
          break;
        }
        case ReferenceKind.Lib: {
          if (options.noLib) continue;
          const lib = referencedLib(host, options, referenceText);
          if (lib !== null) {
            const path = typesQuestionResolver.keep(libPath(resolver, options, lib.bytes()).bytes());
            const code = unsupportedExtensionOfLib(host, options, path);
            if (code !== null) {
              const end = (pos + (referenceText.length >>> 0)) >>> 0;
              unsupportedLibs.push([pos, end, path, code]);
            } else {
              libs.push([path, true, false, null]);
            }
          } else {
            missingReferences.push([pos, 2726]);
          }
          break;
        }
        default: {
          // `getModeForTypeReferenceDirectiveInFile`
          const mode2 = mode === ResolutionMode.None ? impliedFormat : mode;
          const buf = typesQuestionResolver.resolveTypeReferenceAndId(
            referenceText,
            typesQuestionFrom,
            mode2,
            options.traceResolution ? typesTracer : null,
          );
          if (buf !== null) {
            const [found, isExternal, packageId] = buf;
            types.push([typesQuestionResolver.keep(found.bytes()), false, isExternal, packageId]);
          } else {
            missingReferences.push([pos, 2688]);
          }
          break;
        }
      }
    }
    references.add(types.all());
    references.add(libs.all());
    const hasConditionalOrMappedType = hir.types.some(x => {
      const kind = x.kind;
      return kind.kind === TypeNodeKindTag.Cond || kind.kind === TypeNodeKindTag.Mapped;
    });
    const identifiers = countIdentifiers(hir);
    const holds2 =
      !isLib &&
      (hir.hasModuleSyntax || bound.commonjsIndicator !== null) &&
      !hir.isScriptWithCode &&
      (bound.globalAugmentations !== null ? bound.globalAugmentations.all() : []).length === 0;
    const holds3 = holds2 && (bound.ambientModules !== null ? bound.ambientModules.all() : []).length === 0;
    const holds4 = holds3 && (bound.patternAmbientModules !== null ? bound.patternAmbientModules.all() : []).length === 0;
    const isClosed = holds4 && (bound.umdGlobals !== null ? bound.umdGlobals.all() : []).length === 0;
    const addsNoGlobals =
      isClosed && holdsFor(hir.kind as FileKind, kind => kind === FileKind.Ts || kind === FileKind.Tsx) && !hir.isJs && hir.hasModuleSyntax;
    const typeResolutionsTrace = pinned(tracerIntoTraces(typesTracer));
    const resolutionsTrace = pinned(tracerIntoTraces(tracer));
    let parse: Parse;
    try {
      if (parsed instanceof ThrownParse) throw parsed;
      parse = parsed;
    } catch (e) {
      if (!(e instanceof ThrownParse)) throw e;
      parse = new Parse(fileInEmptyIn(e.error.hir.lazy.session), BoundInInArena.emptyIn(), false);
    }
    // `load` fills `path`, `imports` and `edges`.
    const facts = TreeFacts.of(parse.hir, parse.bound);
    const init = pinned(Path.init(NOTHING));
    const mapIn2 = pinned(mapIn<[SemaAtom, ResolutionMode], FileId, typeof OfU32AndResolutionMode>(OfU32AndResolutionMode));
    const few = fewIn(untypedImports);
    const untypedImportFilesFewIn = fewIn(untypedImportFiles);
    const resolvedPackagesFewIn = fewIn(resolvedPackages);
    const untypedImportAlternatesFewIn = fewIn(untypedImportAlternates);
    const jsxImportsFewIn = fewIn(jsxImports);
    const jsonImportsFewIn = fewIn(jsonImports);
    const tsExtensionImportsFewIn = fewIn(tsExtensionImports);
    const fewIn2 = fewIn(arbitraryExtensionImports);
    const arbitraryExtensionFilesFewIn = fewIn(arbitraryExtensionFiles);
    const extensionlessImportsFewIn = fewIn(extensionlessImports);
    const missingReferencesFewIn = fewIn(missingReferences);
    const packageJsonDirectory2 = typesQuestionResolver.packageJsonDirectory(path);
    const packageJsonDirectory = packageJsonDirectory2 !== null ? atoms.intern(packageJsonDirectory2) : ATOM_NONE;
    const edges: Lasting<u32[]> = [];
    const redirectedImports2 = fewIn(redirectedImports);
    const projectReferenceImports2 = fewIn(projectReferenceImports);
    const unbuiltImports2 = fewIn(unbuiltImports);
    const codeEdges: Lasting<u32[]> = [];
    const module = pinned(
      new Module(
        /* path */ init.moved(),
        facts,
        isLib,
        /* imports */ mapIn2.moved(),
        missingReferencesFewIn,
        isEsm,
        specifiesEsm,
        impliedFormat,
        defaultMode,
        packageJsonWithoutType,
        packageJsonDirectory,
        /* untypedImports */ few,
        untypedImportFilesFewIn,
        resolvedPackagesFewIn,
        untypedImportAlternatesFewIn,
        jsxImportsFewIn,
        jsonImportsFewIn,
        tsExtensionImportsFewIn,
        /* arbitraryExtensionImports */ fewIn2,
        arbitraryExtensionFilesFewIn,
        extensionlessImportsFewIn,
        redirectedImports2,
        projectReferenceImports2,
        unbuiltImports2,
        /* projectReferenceSource */ ATOM_NONE,
        redirectForResolution,
        edges,
        /* isFromExternalLibrary */ false,
        /* isLeaf */ false,
        /* isReadByEveryTask */ false,
        /* importsFromUnresolvedReexports */ false,
        addsNoGlobals,
        isClosed,
        hasConditionalOrMappedType,
        identifiers,
        role,
        /* compiled */ null,
        codeEdges,
        /* isInTypesProgram */ true,
        /* runsOtherCode */ false,
        /* holdsCodeThatNeverRuns */ false,
      ),
    );
    roomsForSpecifiers = rooms;
    const trees = new ModuleTrees(parse.hir, parse.bound, new Vec<TransientSymbol>());
    return new Loaded(
      arenaBoxNewIn<Pinned<ModuleWithTrees>>(new ModuleWithTrees(module.moved(), trees)),
      /* parse */ null,
      imports.moved(),
      references.moved(),
      /* referenceNumbers */ new Vec<u32>(),
      unsupportedLibs.moved(),
      typeResolutionsTrace.moved(),
      resolutionsTrace.moved(),
    );
  }

  /** The files with `GetIncludeProcessorDiagnostics`. */
  filesWithIncludeProblems(): Vec<FileId> {
    const all = this.includeErrors;
    const end = this.modules.length;
    const files = pinned(new Vec<u32>());
    for (let i = 0; i < end; i++) {
      const item = i >>> 0;
      const list = this.module(item).missingReferences;
      if ((list !== null ? list.all() : []).length === 0) continue;
      files.push(item);
    }
    for (const item of all) files.push(item[0]);
    sharedSortUnstable<FileId>(files.all(), u32Cmp);
    files.dedup((x, y) => x === y);
    return files.moved();
  }

  /** The module that `file` imports implicitly for its JSX. */
  jsxRuntime(file: FileId): SemaAtom | null {
    const module = this.modules.room[file];
    // `resolveImportsAndModuleAugmentations`: only `ScriptKindTSX` and `ScriptKindJSX` import it.
    if (!isJsxFileName(module.module.module.path.pretty)) return null;
    const runtime = jsxRuntimeOf(filesModuleOptions(this, file), this.hir(file), this.atoms);
    if (runtime === null) return null;
    return this.atoms.lookup(runtime.bytes());
  }

  /** `fileIndexMap`: the index of `file` among the files of the program, which `compareNodes` uses. */
  rankOfFile(file: FileId): u32 {
    return this.ranks[file];
  }

  /** `getDefaultLibFilePriority` */
  defaultLibFilePriority(file: FileId): usize {
    const path = this.modules.room[file].module.module.path.pretty;
    const rest = stripPrefixBytes(
      path,
      trimEndWith(this.options.libDir.bytes(), c => c === ch("/")),
    );
    const isInLibDir = rest !== null && startsWithText(rest, "/");
    if (isInLibDir) {
      const lastIndex = immutableLastIndexOfChar(path, ch("/"));
      const basename = cut(path, lastIndex !== null ? lastIndex + 1 : 0);
      if (isText(basename, "lib.d.ts") || isText(basename, "lib.es6.d.ts")) return 0;
      const name = stripPrefix(basename, "lib.") ?? basename;
      const name2 = stripSuffix(name, ".d.ts") ?? name;
      let off: usize = 0;
      let index: usize | null = null;
      let count = 0;
      for (const item of KEY_LENS_LIBS) {
        const key = cut(KEY_BLOB_LIBS, off, off + item);
        off += item;
        if (isSame(key, name2)) {
          index = count;
          break;
        }
        count++;
      }
      if (index !== null) return index + 1;
    }
    return libsLen() + 2;
  }

  /**
   * `getProcessedFiles`: `collectFiles(rootTasks)` walks depth first from each task and lists a file after
   * everything it refers to. The files with a `libFile` come first, sorted (`sortLibs`).
   */
  declarationOrder(starts: Lasting<FileId[]>, summaries: Lasting<ModuleSummary[]>): Vec<FileId> {
    const seen = pinned(vecOf(filled(this.modules.length, false)));
    const libs = pinned(new Vec<u32>());
    const others = pinned(new Vec<u32>());
    // `rootTasks`: the root files, the libraries, what the automatic type directives resolve to.
    const { libsEnd: from, rootsEnd: to, libsEnd: to2, rootsEnd: from2 } = this;
    const all: Pinned<Vec<FileId>> = new Vec<u32>();
    for (let i = from; i < to; i++) all.push(starts[i]);
    for (let i = 0; i < to2; i++) all.push(starts[i]);
    for (let i = from2; i < starts.length; i++) all.push(starts[i]);
    for (const start of all.all()) {
      // (file, how many of its edges have been followed)
      const stack = pinned(new Vec<[u32, usize]>());
      const old = seen.room[start];
      seen.room[start] = true;
      if (!old) stack.push([start, 0]);
      for (;;) {
        const last = stack.length - 1;
        if (stack.length === 0) break;
        const [file, next] = stack.room[last];
        const edges = summaries[file].edges;
        if (next < edges.length) {
          const edge = edges[next];
          stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1];
          const old = seen.room[edge];
          seen.room[edge] = true;
          if (!old) stack.push([edge, 0]);
        } else {
          if (summaries[file].isLib) libs.push(file);
          else others.push(file);
          if (stack.length > 0) stack.pop();
        }
      }
    }
    filesOrderCodeFiles(this, seen.all(), libs, others);
    if (this.options.ordersFilesAsListed)
      sharedSortBy(others.all(), (given, given2) =>
        compareAsListed(this.modules.room[given].module.module.path.pretty, this.modules.room[given2].module.module.path.pretty),
      );
    sharedSortByCachedKey(libs.all(), given => this.defaultLibFilePriority(given), usizeCmp);
    libs.add(others.all());
    return libs.moved();
  }

  /** True if `mergeModuleAugmentation` merges `symbol` of `file`. */
  mergesModuleAugmentation(file: FileId, symbol: SymbolId): boolean {
    const trees = this.trees(file);
    const collected = pinned(moduleAugmentations(trees.hir, this.atoms));
    return mergesModuleAugmentation(trees.bound, collected.all(), symbol);
  }

  /**
   * `declaring` is `order` minus the modules without a global augmentation, an `export as namespace` or a
   * `declare module`.
   * `lastResort`: `Options.declarationsOfLastResort`.
   */
  merge(host: DynHost, declaring: Lasting<FileId[]>, lastResort: FileId | null): void {
    this.recordsModuleLinks = true;
    this.makeGlobalThisSymbol();
    // `initializeChecker`: file by file, the declarations of scripts and the names under which
    // modules are globally visible; then the global augmentations of modules.
    const count = declaring.length;
    const count2 = count + declaring.length;
    for (let i = 0; i < count2; i++) {
      const [id, augmentations]: [FileId, boolean] = i < count ? [declaring[i], false] : [declaring[i - count], true];
      if (lastResort === id) continue;
      const trees = this.trees(id);
      const { hir, bound } = trees;
      const additions = pinned(new Vec<[u32, u32]>());
      if (!augmentations && !this.modules.room[id].module.module.isModule()) additions.add(bound.table(bound.scopes[0].locals));
      if (augmentations && (bound.globalAugmentations !== null ? bound.globalAugmentations.all() : []).length !== 0) {
        const collected = pinned(moduleAugmentations(hir, this.atoms));
        const list = bound.globalAugmentations;
        const all: Lasting<u32[]> = list !== null ? list.all() : [];
        for (const augmentation of all) {
          if (!mergesModuleAugmentation(bound, collected.all(), augmentation)) continue;
          const exports = bound.symbol(augmentation).exports;
          additions.add(bound.table(exports));
        }
      }
      const all = additions.all();
      for (const [name, s] of all) {
        const sym: Sym = new Sym(id, s);
        // `mergeGlobalSymbol`
        const existing = this.globals.get(name);
        const merged = existing !== null ? this.mergeSymbol(existing, sym, false) : this.getMergedSymbol(sym);
        this.globals.insert(name, merged);
      }
      // The first declaration of a name owns it. What a later file declares under the name of
      // a module is merged into the module.
      if (!augmentations) {
        const list = this.modules.room[id].trees().bound.umdGlobals;
        const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
        for (const [name, symbol] of all) if (!this.globals.containsKey(name)) this.globals.insert(name, new Sym(id, symbol));
      }
    }
    // Such a name is global, as for the project of its file. Where TypeScript would report a duplicate it stays the
    // file's own, as in a module.
    for (const id of declaring) {
      const trees = this.trees(id);
      const { hir, bound } = trees;
      if (!hir.isScriptWithCode) continue;
      const erased = pinned(findErasedDeclarations(hir));
      const all = bound.table(bound.scopes[0].locals);
      const found = pinned(new Vec<[u32, u32]>());
      for (const item of all) {
        const symbol = item[1];
        const boundFound = bound.symbol(symbol).decls.every(item => erased.has(item));
        if (!boundFound) continue;
        found.push(item);
      }
      const foundAll = found.all();
      for (const [name, symbol] of foundAll) {
        const own: Sym = new Sym(id, symbol);
        const existing = this.globals.get(name);
        let merged: Sym;
        if (existing !== null && this.canMerge(existing, own)) {
          merged = this.mergeSymbol(existing, own, false);
        } else {
          if (existing !== null) continue;
          merged = this.getMergedSymbol(own);
        }
        this.globals.insert(name, merged);
      }
    }
    if (lastResort !== null) {
      const bound = this.bound(lastResort);
      const locals = pinned(vecCopied<[u32, u32]>(bound.table(bound.scopes[0].locals)));
      const all = locals.all();
      for (const [name, symbol] of all) {
        if (!this.globals.containsKey(name)) {
          const merged = this.getMergedSymbol(new Sym(lastResort, symbol));
          this.globals.insert(name, merged);
        }
      }
    }
    const augmentations = pinned(new Vec<[u32, u32, Sym]>());
    const all: Lasting<u32[]> = lastResort !== null ? [lastResort] : [];
    const vec: Pinned<Vec<FileId>> = new Vec<u32>();
    for (const item of declaring) {
      if (lastResort === item) continue;
      vec.push(item);
    }
    for (const item of all) vec.push(item);
    for (const id of vec.all()) {
      // `c.patternAmbientModules`
      const bound = this.modules.room[id].trees().bound;
      const list = bound.patternAmbientModules;
      const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
      for (const [name, symbol] of all) {
        const text = this.atoms.bytes(name);
        const star = indexOfCharUsize(text, ch("*"));
        if (star !== null) {
          const prefix = sliceIn_U8(cut(text, 0, star));
          const suffix = sliceIn_U8(cut(text, star + 1));
          const sym: Sym = new Sym(id, symbol);
          this.ambientPatterns.push([prefix, suffix, sym]);
        }
      }
      let collected: Pinned<Vec<ModuleId>> | null = null;
      const ambientModules = this.bound(id).ambientModules;
      const end = (ambientModules !== null ? ambientModules.all() : []).length;
      for (let at = 0; at < end; at++) {
        const list = this.bound(id).ambientModules;
        const [name, symbol, isGlobal]: [u32, u32, boolean] = (list !== null ? list.all() : [])[at];
        const sym: Sym = new Sym(id, symbol);
        if (!isGlobal) {
          const trees = this.trees(id);
          if (collected === null) collected = moduleAugmentations(trees.hir, this.atoms);
          if (mergesModuleAugmentation(trees.bound, collected.all(), symbol)) augmentations.push([id, name, sym]);
          continue;
        }
        // `!IsExternalOrCommonJSModule(file)`: it is a local of a CommonJS module.
        if (this.modules.room[id].module.module.facts.hasCommonjsIndicator) continue;
        const existing = this.ambientModules.get_2(name);
        if (existing !== null && lastResort === id) continue;
        const merged = existing !== null ? this.mergeSymbol(existing, sym, false) : sym;
        this.ambientModules.insert(name, merged);
      }
    }
    if (this.ambientPatterns.length !== 0) {
      const each = pinned(new Vec<u32>());
      const byEnd = pinned(vecOf<Pinned<Vec<u32>>>(madeTimes(0x101, () => each.clone())));
      const bytess = this.ambientPatterns.all();
      for (let at = 0; at < bytess.length; at++) {
        const [, all] = bytess[at];
        const end = all.length > 0 ? all[all.length - 1] : 0x100;
        byEnd.room[end].push(at >>> 0);
      }
      const all = byEnd.all();
      const vec = pinned(new Vec<Lasting<u32[]>>());
      vec.reserve(all.length);
      for (const item of all) vec.push(sliceIn<u32>(item.all()));
      this.ambientPatternsByEnd = vec.all();
    }
    const syms = augmentations.all();
    for (const [file, name, sym] of syms) {
      // `mergeModuleAugmentation`: an augmentation of a module that doesn't exist is
      // ignored.
      const mainModule = this.moduleOfSpecifierAs(file, name, this.module(file).defaultMode);
      if (mainModule !== null) {
        // An augmentation of a module that is `export = ns` is merged into `ns`.
        const mainModule2 = this.externalModuleSymbolToAugment(mainModule);
        // `mergeModuleAugmentation`: a module whose `export =` target isn't a
        // namespace can't be augmented.
        if ((this.flags(mainModule2) & SYM_FLAGS_NAMESPACE) === 0) {
          this.augmentationsOfNonModules.push(sym);
          continue;
        }
        // `mergeModuleAugmentation`: an augmentation of `a.svg`, which only the pattern
        // `*.svg` declares, isn't merged into the pattern. Instead the contents of the
        // pattern are merged into the augmentation, which is registered under its own
        // name. A pattern that several scripts declare isn't the symbol of any of them
        // (`mainModule == module.Symbol`), and is augmented like any module.
        if (this.ambientPatterns.all().some(x => x[2].equals(mainModule2))) {
          const merged = this.mergeSymbol(sym, mainModule2, true);
          this.patternAugmentations.insert(name, merged);
          continue;
        }
        // An augmentation of a name that the module only re-exports with `export *` is
        // merged into the symbol at its declaration.
        // `getResolvedMembersOrExportsOfSymbol` calls `getExportsOfModuleWorker`, and
        // stores nothing in `moduleSymbolLinks`.
        let resolvedExports: Pinned<SymbolMap>;
        if (pinned(this.exportStarsOf(mainModule2)).length === 0) {
          resolvedExports = SymbolMap.newIn();
        } else {
          const links = this.isLinked
            ? pinned(exportsOfModuleWorker_ProgramLinked(this, mainModule2))
            : pinned(
                resolveBeforeLink_ModuleSymbolLinksFn(() => {
                  const resolver = pinned(AliasResolver.new(this, null));
                  return exportsOfModuleWorker(resolver, mainModule2);
                }),
              );
          for (const collision of links.exportCollisions) {
            const [target, source] = collision.symbols;
            this.recordCircularAliases(target);
            this.recordCircularAliases(source);
            this.exportCollisionsAtMerge.push(collision);
          }
          resolvedExports = links.resolvedExports.moved();
        }
        const exportsInTable = this.exportsInTable(sym).all();
        for (const [name, addition] of exportsInTable) {
          if (this.export(mainModule2, name) === null) {
            const found = resolvedExports.get(name);
            if (found !== null) {
              const resolved: Sym | null = this.isNonLocalAlias(found) ? this.resolveAliasIfNeeded(found) : found;
              if (resolved === null) {
                this.recordCircularAliases(found);
                continue;
              }
              // `mergeSymbol`: symbols that can't merge stay separate, and the
              // module has the augmentation's symbol under the name.
              const self = this.flags(resolved);
              if ((self & getExcludedSymbolFlags(this.flags(addition))) !== 0) {
                // `reportMergeSymbolError(target, source)`, where `target` is the
                // entry: an alias isn't resolved.
                const rejectedTarget = this.isNonLocalAlias(found) ? found : this.canonical(resolved);
                this.rejectMerge(rejectedTarget, addition);
                continue;
              }
              this.mergeSymbol(found, addition, false);
            }
          }
        }
        this.mergeSymbol(mainModule2, sym, false);
      }
    }
    this.recordsModuleLinks = false;
    const mut = this.moduleLinksAtMerge.getMut().all();
    if (mut.length !== 0) {
      const vec = pinned(new Vec<Sym>());
      vec.reserve(mut.length);
      for (const item of mut) vec.push(item[0]);
      this.modulesResolvedAtMerge = vec.all();
    }
    const moduleCells = this.modules.all();
    for (let index = 0; index < moduleCells.length; index++) {
      const module = moduleCells[index];
      const file = index >>> 0;
      const namesTakenFromImports = module.trees().bound.namesTakenFromImports();
      for (const [import_, taker] of namesTakenFromImports) this.placeholders.push([new Sym(file, import_), taker]);
    }
    // Each file is visited once, however many of its names are redirected.
    const placeholders = pinned(this.placeholders.taken());
    sharedSortUnstable2<Sym, u32>(placeholders.all(), symCmp, u32Cmp);
    for (const filePlaceholders of chunkByList(placeholders.all(), (a, b) => a[0].file === b[0].file)) {
      const isPlaceholder = (symbol: Aim<SymbolId>): void => {
        const key = aimed<u32>(symbol);
        const i = searchBy(filePlaceholders, x => symbolIdCmp(x[0].id, key));
        if (!(i instanceof ThrownUsize)) {
          aim<u32>(symbol, filePlaceholders[i][1]);
          return;
        }
      };
      const moduletrees = this.modules.room[filePlaceholders[0][0].file].treesMut();
      const bound = moduletrees.bound;
      const ref = new Ref<Lasting<[u32, u32][]>>(bound.entries);
      makeOwnedIn(ref);
      bound.entries = ref.value;
      bound.exprSymbol.changeEachIn(isPlaceholder);
      const entries = bound.entries;
      for (let i = 0; i < entries.length; i++) {
        isPlaceholder(
          new ToPlace<u32>(
            () => entries[i][1],
            x => {
              entries[i] = [entries[i][0], x];
            },
          ),
        );
      }
    }
    // The binder resolved the identifiers of the local symbols to the exports.
    const clonedLocals = pinned(this.clonedLocals.taken());
    sharedSortUnstable2<Sym, u32>(clonedLocals.all(), symCmp, u32Cmp);
    for (const fileLocals of chunkByList(clonedLocals.all(), (a, b) => a[0].file === b[0].file)) {
      const treesMut = this.modules.room[fileLocals[0][0].file].treesMut();
      const { hir, bound } = treesMut;
      const names = pinned(new Vec<u32>(64));
      names.reserve(fileLocals.length);
      for (const fileLocal of fileLocals) {
        names.push(bound.symbol(fileLocal[1]).name);
      }
      let next: ExprId = 0;
      bound.exprSymbol.changeEachIn((symbol: Aim<SymbolId>): void => {
        const e = next;
        next = (next + 1) >>> 0;
        const first = partitionPoint(
          fileLocals,
          0,
          fileLocals.length,
          (it: [Sym, SymbolId]): boolean => symbolIdCmp(it[0].id, aimed<u32>(symbol)) < 0,
        );
        if (!(first < fileLocals.length) || fileLocals[first][0].id !== aimed<u32>(symbol)) return;
        // Several local symbols can have one `exportSymbol`.
        const exprKind = hir.exprs[e].kind;
        if (exprKind.kind === ExprKindTag.Ident) {
          const name = exprKind.value;
          const end = fileLocals.length;
          let found: usize | null = null;
          for (let item = first; item < end; item++) {
            if (fileLocals[item][0].id !== aimed<u32>(symbol)) break;
            if (names.room[item] === name) {
              found = item;
              break;
            }
          }
          const local: usize | null = found;
          if (local !== null) {
            aim<u32>(symbol, fileLocals[local][1]);
            return;
          }
        }
      });
    }
    // `addUndefinedToGlobalsOrErrorOnRedeclaration`
    if (this.modules.length !== 0 && !this.globals.containsKey(KNOWN_undefined)) this.globals.insert(KNOWN_undefined, this.undefinedSymbol);
    const counts = pinned(this.makeTransientSymbols(host));
    // The target an alias resolved to during the symbol merge may since have become part of a merged symbol.
    const session = this.session;
    const countsAll = counts.all();
    let total: usize = 0;
    const bases = pinned(vecOf<u32>([0]));
    for (const len of countsAll) {
      total += len;
      bases.push(total);
    }
    const symbols = new Bases(exactCopy(bases.all()), []);
    this.aliasSymbolLinks.become(ValuesBySymbol.new<AliasSymbolLinks>(symbols));
    const syms2 = this.circularAtMerge.all();
    const syms3 = this.resolvedAtMerge.all();
    {
      for (const [alias, links] of syms2) {
        this.aliasSymbolLinks.insert(alias, links);
      }
      for (const [alias, links] of syms3) {
        this.aliasSymbolLinks.insert(alias, links);
      }
    }
    this.memo.become(Memo.new(symbols));
    const iterator = pinned(this.mergedSymbols.getKeys());
    for (let part = iterator.next(); part !== null; part = iterator.next()) this.memo.whole.insert(part, this.canonical(part));
    const keys = pinned(this.mergedParts.getKeys());
    for (let whole = keys.next(); whole !== null; whole = keys.next()) this.memo.whole.insert(whole, whole);
    const atMerge = pinned(new Vec<[Sym, Pinned<ModuleSymbolLinks>]>());
    const result = this.moduleLinksAtMerge.getMut();
    const old = pinned(result.moved());
    result.become(atMerge);
    const oldSyms = old.all();
    for (const [module, links] of oldSyms) {
      const links2 = pinned(this.withMergedExports(links));
      this.memo.moduleLinks.insert(module, links2);
    }
    this.isMerged = true;
  }

  /**
   * Converts `links`, whose `resolvedExports` are the tables' entries, to the form that's
   * stored once symbols are merged.
   */
  withMergedExports(links: Pinned<ModuleSymbolLinks>): ModuleSymbolLinks {
    const unmerged = pinned(new Vec<[u32, Sym]>());
    const end = links.resolvedExports.entries.length;
    for (let at = 0; at < end; at++) {
      const [name, symbol] = links.resolvedExports.entries.room[at];
      const merged = this.canonical(symbol);
      if (!merged.equals(symbol)) {
        unmerged.push([name, symbol]);
        links.resolvedExports.insert(name, merged);
      }
    }
    if (unmerged.length !== 0) {
      links.unmergedExports = sliceIn(unmerged.all());
    }
    return links.moved();
  }

  symbolsMut(file: FileId): Pinned<Symbols> {
    return this.modules.room[file].treesMut().bound.symbols;
  }

  /** `newSymbol`: a symbol of the first file. */
  newSymbol(flags: SymFlags, name: SemaAtom): Sym {
    const moduletrees = this.modules.room[0].treesMut();
    const symbols = moduletrees.bound.symbols;
    const symbol = new BindSymbol(
      name,
      (flags | SYM_FLAGS_TRANSIENT) >>> 0,
      /* decls */ [],
      /* valueDeclaration */ 0xffffffff,
      /* parent */ SYMBOL_ID_NONE,
      /* exports */ TABLE_ID_NONE,
      /* members */ TABLE_ID_NONE,
      /* exportSymbol */ SYMBOL_ID_NONE,
    );
    symbols.push(symbol);
    return new Sym(0, ((symbols.len() >>> 0) - 1) >>> 0);
  }

  /**
   * `NewChecker`: `c.unknownSymbol = c.newSymbol(ast.SymbolFlagsProperty, "unknown")`,
   * `c.undefinedSymbol = c.newSymbol(ast.SymbolFlagsProperty, "undefined")`,
   * `c.globalThisSymbol = c.newSymbolEx(ast.SymbolFlagsModule, "globalThis", ..)`, `c.globalThisSymbol.Exports = c.globals`
   */
  makeGlobalThisSymbol(): void {
    if (this.modules.length === 0) return;
    this.unknownSymbol = this.newSymbol(SYM_FLAGS_PROPERTY, KNOWN_unknown);
    this.prototypeSymbol = this.newSymbol(SYM_FLAGS_PROPERTY, prototype);
    this.undefinedSymbol = this.newSymbol(SYM_FLAGS_PROPERTY, KNOWN_undefined);
    this.globalThisSymbol = this.newSymbol(SYM_FLAGS_MODULE | SYM_FLAGS_MERGED, globalThis);
    this.globals.insert(globalThis, this.globalThisSymbol);
  }

  /**
   * `symbol.Exports` of a transient symbol. `c.globalThisSymbol.Exports = c.globals`: they're
   * the same table, even while the symbol merge fills it.
   */
  mergedExportsOf(symbol: Sym): Pinned<SymbolMap> | null {
    "use inline";
    if (symbol.equals(this.globalThisSymbol)) return this.globals;
    return this.mergedExports.get_2(symbol);
  }

  /** `target.Exports` of a transient symbol, during the symbol merge. */
  exportsOfTransientSymbol(target: Sym): Pinned<SymbolMap> {
    if (target.equals(this.globalThisSymbol)) return this.globals;
    const exports: HashbrownMapEntry<
      Sym,
      Pinned<SymbolMap>,
      true,
      HashbrownMapHashMap<Sym, Pinned<SymbolMap>, typeof OfSym, Records<SymbolMap>>
    > = this.mergedExports.entry(target);
    return entryOrInsertWith<Pinned<SymbolMap>, Records<SymbolMap>>(exports, () => SymbolMap.newIn());
  }

  /** `getMergedSymbol` */
  getMergedSymbol(sym: Sym): Sym {
    return this.mergedSymbols.get_2(sym) ?? sym;
  }

  /** `recordMergedSymbol` */
  recordMergedSymbol(target: Sym, source: Sym): void {
    const id = source.id;
    const all = this.symbolsMut(source.file).list;
    all.room[id] = all.room[id].withFlags((all.room[id].flags | SYM_FLAGS_MERGED) >>> 0);
    this.mergedSymbols.insert(source, target);
  }

  /**
   * `newSymbol(target.Flags, target.Name)`, for `alias`. Its other contents are read from
   * `target` as long as nothing is merged into it: see `parts` and `holderOfExports`.
   */
  transientSymbolFor(alias: SymbolId, target: Sym, isCombined: boolean): [TransientSymbol, BindSymbol] {
    const links = new TransientSymbol(alias, SYMBOL_ID_NONE, target, isCombined);
    let flags: SymFlags = (this.flags(target) | SYM_FLAGS_MERGED | SYM_FLAGS_TRANSIENT) >>> 0;
    if (isCombined) flags = (flags | SYM_FLAGS_PROPERTY) >>> 0;
    const symbol = new BindSymbol(
      this.symbol(target).name,
      flags,
      /* decls */ [],
      this.symbol(target).valueDeclaration,
      /* parent */ SYMBOL_ID_NONE,
      /* exports */ TABLE_ID_NONE,
      /* members */ TABLE_ID_NONE,
      /* exportSymbol */ SYMBOL_ID_NONE,
    );
    return [links, symbol];
  }

  /**
   * The symbol that `cloneTypeAsModuleType` creates from `symbol` for `originatingImport`
   * during the symbol merge, as a merge target: it gets a copy of the current contents of
   * `symbol`. Unlike `cloneSymbol` it leaves `symbol` unchanged, and no merge is recorded.
   */
  cloneTypeAsModuleType(symbol: Sym, originatingImport: Sym): Sym {
    const created = pinned(vecOf<[TransientSymbol, BindSymbol]>([this.transientSymbolFor(originatingImport.id, symbol, false)]));
    const trees = this.modules.room[originatingImport.file].treesMut();
    addTransientSymbols(trees, created);
    const clone = new Sym(originatingImport.file, ((trees.bound.symbols.len() >>> 0) - 1) >>> 0);
    const parts = pinned(vecOf<Sym>(listDeref<Sym>(this.parts(symbol)).slice()));
    this.mergedParts.insertSym(clone, parts);
    const exports = pinned(SymbolMap.fromIterIn(this.exportsInTable(symbol)));
    this.mergedExports.insertSymbolMap(clone, exports);
    return clone;
  }

  /**
   * `resolveExternalModuleSymbol(mainModule)` of `mergeModuleAugmentation`. If the `export =` of `module` resolves
   * through an `import * as ns`, `resolveESModuleSymbol` creates the clone now, from the current contents. Whether
   * it does is decided from the symbol tables, because there are no types yet.
   */
  externalModuleSymbolToAugment(module: Sym): Sym {
    const value = this.moduleValue(module);
    const at = this.export(module, export_equals);
    if (at === null) return value;
    let at2 = at;
    for (let i = 0; i < 32; i++) {
      if (!this.isNonLocalAlias(at2)) return value;
      const import_ = this.declarationOfAliasSymbol(at2);
      if (import_ !== null && import_[1].kind === DeclKind.ImportNamespace) {
        const file = import_[0];
        const import2 = getValueOfDecl(import_[1]);
        const import3 = this.hir(file).imports[import2];
        const mode = this.modeOfImport(file, import3.mode);
        const imported = this.moduleOfSpecifierAs(file, import3.spec, mode);
        // `hasSignatures(typ) || getPropertyOfType(typ, "default") != nil || isEsmCjsRef`
        if (
          (this.flags(value) & (SYM_FLAGS_FUNCTION | SYM_FLAGS_CLASS)) === 0 &&
          this.export(value, KNOWN_default) === null &&
          !(imported !== null && this.isCommonjsToNode(file, imported))
        )
          return value;
        const originatingImport = this.canonical(at2);
        const clone = this.moduleClone(originatingImport);
        if (clone !== null) return clone;
        return this.cloneTypeAsModuleType(value, originatingImport);
      }
      const next = this.aliasTarget(at2);
      if (next !== null && !next.equals(at2)) at2 = next;
      else return value;
    }
    return value;
  }

  /**
   * `symbolFromModule` of `getExternalModuleMember` for `alias`, in the case where
   * `combineValueAndTypeSymbols` creates a symbol from it if `symbolFromVariable` is a property.
   * That's the case when it isn't a value.
   */
  typeSymbolToCombine(alias: Sym): Sym | null {
    if (!this.isNamedImportFromExportEquals(alias)) return null;
    const declarationOfAliasSymbol = this.declarationOfAliasSymbol(alias);
    if (declarationOfAliasSymbol === null) return null;
    const [file, decl] = declarationOfAliasSymbol;
    const externalModuleMemberOf = this.externalModuleMemberOf(file, decl);
    if (externalModuleMemberOf === null) return null;
    const [spec, mode, name] = externalModuleMemberOf;
    // `{ default as d }` is another syntax for the default import, but not in a binding
    // pattern.
    if (name === KNOWN_default && decl.kind !== DeclKind.Require) return null;
    const module = this.moduleOfSpecifierAs(file, spec, mode);
    if (module === null) return null;
    // `getExportOfModule` ends in `resolveSymbol`: `namespace N { export { I as name } }`.
    const moduleExport = this.moduleExport(module, name);
    if (moduleExport === null) return null;
    const typeSymbol2 = this.resolveSymbol(moduleExport);
    if (typeSymbol2 === null) return null;
    const typeSymbol = this.canonical(typeSymbol2);
    const isType = (this.flags(typeSymbol) & SYM_FLAGS_VALUE) === 0;
    return isType ? typeSymbol : null;
  }

  /**
   * Returns the module that `getExternalModuleMember` reads `sym`'s name from, if that module has `export =`.
   * Doesn't resolve any alias.
   */
  exportEqualsModuleOfNamedImport(sym: Sym): Sym | null {
    const declarationOfAliasSymbol = this.declarationOfAliasSymbol(sym);
    if (declarationOfAliasSymbol === null) return null;
    const [file, decl] = declarationOfAliasSymbol;
    const externalModuleMemberOf = this.externalModuleMemberOf(file, decl);
    if (externalModuleMemberOf === null) return null;
    const [spec, mode] = externalModuleMemberOf;
    const module = this.moduleOfSpecifierAs(file, spec, mode);
    if (module === null) return null;
    return this.export(module, export_equals) !== null ? module : null;
  }

  /** Returns the `import * as ns` that declares `alias`, if there is one. */
  namespaceImportOf(alias: Sym): Import | null {
    const hir = this.hir(alias.file);
    const all = this.symbol(alias).decls;
    let found: Import | null = null;
    for (const item of all) {
      const import2 = item.kind === DeclKind.ImportNamespace ? hir.imports[item.value] : null;
      if (import2 !== null) {
        found = import2;
        break;
      }
    }
    return found;
  }

  /**
   * Returns the aliases of `file` that may get a transient symbol, in symbol order: every `import * as ns`, and
   * every name imported from a module with `export =`.
   *
   * Doesn't resolve aliases, and doesn't read anything that `makeTransientSymbols` changes when it adds symbols
   * and resolves aliases. So the result doesn't depend on which files were processed earlier, or on which thread.
   */
  transientCandidatesOf(file: FileId): Vec<TransientCandidate> {
    const hir = this.hir(file);
    const bound = this.bound(file);
    const found = pinned(new Vec<TransientCandidate>());
    // Most files don't have a candidate, so skip the scan of their symbols. `hir.imports` and `hir.exports` have
    // the declarations that make an alias a candidate, anywhere in the file. `bound.specifiers` doesn't: it omits
    // an import in the body of an ambient module. `require` only declares an alias in JavaScript.
    let isJs = hir.isJs;
    if (!isJs) {
      const found = hir.imports.some(item => {
        if (atomIsSome(item.namespace)) return true;
        const specifier = item.spec;
        const mode = this.modeOfImport(file, item.mode);
        const moduleOfSpecifierAs = this.moduleOfSpecifierAs(file, specifier, mode);
        return moduleOfSpecifierAs !== null && this.export(moduleOfSpecifierAs, export_equals) !== null;
      });
      isJs = found;
    }
    let mayHaveOne = isJs;
    if (!mayHaveOne) {
      const all = hir.exports;
      let holds: boolean = false;
      for (const item of all) {
        if (item.hasModuleSpecifier) {
          const specifier = item.spec;
          const mode = this.modeOfImport(file, item.mode);
          const moduleOfSpecifierAs = this.moduleOfSpecifierAs(file, specifier, mode);
          if (moduleOfSpecifierAs !== null && this.export(moduleOfSpecifierAs, export_equals) !== null) {
            holds = true;
            break;
          }
        }
      }
      mayHaveOne = holds;
    }
    if (!mayHaveOne) return found.moved();
    let lastAsked: [[FileId, SemaAtom, ResolutionMode], boolean] | null = null as [[u32, u32, ResolutionMode], boolean] | null;
    const end = bound.symbols.list.length;
    for (let id = 0; id < end; id++) {
      const symbol = bound.symbols.at(id);
      const id2 = id >>> 0;
      const alias: Sym = new Sym(file, id2);
      // One already exists if it was merged into during the symbol merge.
      if (
        (symbol.flags & SYM_FLAGS_ALIAS) === 0 ||
        !this.canonical(alias).equals(alias) ||
        this.trees(file)
          .transientSymbols.all()
          .some(x => x.alias === id2)
      )
        continue;
      const import_ = this.namespaceImportOf(alias);
      if (import_ === null) {
        const declarationOfAliasSymbol = this.declarationOfAliasSymbol(alias);
        if (declarationOfAliasSymbol === null) continue;
        const [of, decl] = declarationOfAliasSymbol;
        const externalModuleMemberOf = this.externalModuleMemberOf(of, decl);
        if (externalModuleMemberOf === null) continue;
        const [spec, mode] = externalModuleMemberOf;
        let isFromExportEquals: boolean;
        done2: {
          if (lastAsked !== null) {
            const [last, answer] = lastAsked;
            if (last[0] === of && last[1] === spec && last[2] === mode) {
              isFromExportEquals = answer;
              break done2;
            }
          }
          const module = this.moduleOfSpecifierAs(of, spec, mode);
          const answer = module !== null && this.export(module, export_equals) !== null;
          lastAsked = [[of, spec, mode], answer];
          isFromExportEquals = answer;
        }
        if (isFromExportEquals) found.push({ kind: TransientCandidateKind.Unresolved, value: id2 });
        continue;
      }
      const mode = this.modeOfImport(file, import_.mode);
      const module = this.moduleOfSpecifierAs(file, import_.spec, mode);
      if (module === null) continue;
      if (this.export(module, export_equals) !== null) {
        found.push({ kind: TransientCandidateKind.Unresolved, value: id2 });
        continue;
      }
      // Same as `moduleValue`, for a module without `export =`.
      const target = this.canonical(module);
      if (!this.isNonLocalAlias(target)) {
        const [links, symbol2]: [TransientSymbol, BindSymbol] = this.transientSymbolFor(id2, target, false);
        found.push({ kind: TransientCandidateKind.Known, first: links, second: symbol2 });
      }
    }
    return found.moved();
  }

  /**
   * Returns the transient symbol to create for alias `id` of `file`, which is a `TransientCandidate.Unresolved`. An
   * `import * as ns` gets one, and so does a name for which `typeSymbolToCombine` returns a symbol.
   */
  transientSymbolOf(file: FileId, id: SymbolId): [TransientSymbol, BindSymbol] | null {
    const alias = new Sym(file, id);
    const import_ = this.namespaceImportOf(alias);
    let target: Sym | null;
    if (import_ !== null) {
      const mode = this.modeOfImport(file, import_.mode);
      const module = this.moduleOfSpecifierAs(file, import_.spec, mode);
      target = module !== null ? this.moduleValue(module) : null;
    } else {
      target = this.typeSymbolToCombine(alias);
    }
    if (!(target !== null && !this.isNonLocalAlias(target))) return null;
    return this.transientSymbolFor(id, target, import_ === null);
  }

  /** Returns the transient symbols to create for `file`, given its candidates in `found`. */
  transientSymbolsOf(file: FileId, found: Pinned<Vec<TransientCandidate>>): Vec<[TransientSymbol, BindSymbol]> {
    const created = pinned(roomy<[TransientSymbol, BindSymbol]>(found.length));
    for (const candidate of found.all()) {
      if (candidate.kind === TransientCandidateKind.Known) {
        const { first: links, second: symbol } = candidate;
        created.push([links, symbol]);
      } else {
        const alias = candidate.value;
        const transientSymbolOf = this.transientSymbolOf(file, alias);
        if (transientSymbolOf !== null) created.push(transientSymbolOf);
      }
    }
    return created.moved();
  }

  /**
   * Creates the transient symbols now, because nothing can be added to the shared state once the merge has ended.
   *
   * An alias's target can depend on which aliases were resolved and which symbols were added before it, so that part
   * runs file by file, in order. Few aliases need it.
   *
   * Returns the final symbol count of each file, indexed by `FileId`.
   */
  makeTransientSymbols(host: DynHost): Vec<usize> {
    const order = this.order;
    const found = mappedList<FileId, Pinned<GuardedBy<Pinned<Vec<TransientCandidate>>, never>>>(order, item =>
      GuardedBy.new<Pinned<Vec<TransientCandidate>>, never>(new Vec<TransientCandidate>()),
    );
    const end = this.modules.length;
    const counts = pinned(new Vec<usize>());
    counts.reserve(end);
    for (let i = 0; i < end; i++) counts.push(NOT_COUNTED);
    host.parallel(order.length, at => {
      const file = order[at];
      const next = pinned(this.transientCandidatesOf(file));
      {
        using made = found.room[at].lock();
        made.unsynchronizedValue.become(next);
      }
      const count = this.bound(file).symbols.len();
      counts.room[file] = count;
    });
    const counts2 = mappedList<usize, usize>(counts.all(), item => item);
    const guardedBys = found.all();
    const count = Math.min(order.length, guardedBys.length);
    for (let i = 0; i < count; i++) {
      const file = order[i];
      const created = pinned(this.transientSymbolsOf(file, pinned(guardedBys[i].getMut().taken())));
      if (created.length === 0) continue;
      const transientSymbols = created.all();
      this.hasSymbolsToCombine ||= transientSymbols.some(x => x[0].isCombined);
      counts2.room[file] = saturatingAddUsize(counts2.room[file], created.length);
      addTransientSymbols(this.modules.room[file].treesMut(), created);
    }
    const all = counts2.all();
    const moduleCells = this.modules.all();
    const count2 = Math.min(all.length, moduleCells.length);
    for (let i = 0; i < count2; i++) {
      const module = moduleCells[i];
      if (all[i] === NOT_COUNTED) {
        const next = module.trees().bound.symbols.len();
        all[i] = next;
      }
    }
    return counts2.moved();
  }

  /**
   * `cloneSymbol`. The clone is a symbol of the same file as `symbol`, so `decls`, `parent` and
   * `exports` have the same meaning as for `symbol`. It takes over the table entries of
   * `symbol`: from now on `canonical` redirects past `symbol`.
   */
  cloneSymbol(symbol: Sym): Sym {
    const parts = this.mergedParts.removeSym(symbol);
    const exports = this.mergedExports.removeSymbolMap(symbol);
    const members = this.mergedMembers.removeSymbolMap(symbol);
    const cloned = this.symbol(symbol);
    const isExported = (cloned.flags & SYM_FLAGS_EXPORT_VALUE) !== 0;
    const symbolId = symbolIdSome(cloned.exportSymbol);
    const export_ = symbolId !== null && isExported ? symbolId : null;
    const clone = new BindSymbol(
      cloned.name,
      (cloned.flags | SYM_FLAGS_MERGED | SYM_FLAGS_TRANSIENT) >>> 0,
      sliceIn(cloned.decls),
      cloned.valueDeclaration,
      cloned.parent,
      cloned.exports,
      cloned.members,
      /* exportSymbol */ SYMBOL_ID_NONE,
    );
    if (export_ !== null) {
      const export2 = new Sym(symbol.file, export_);
      this.clonedLocals.push([export2, symbol.id]);
    }
    const symbols = this.symbolsMut(symbol.file);
    const result = new Sym(symbol.file, symbols.len() >>> 0);
    symbols.push(clone);
    const parts2 = parts ?? pinned(vecFromIterIn2([symbol]));
    this.mergedParts.insertSym(result, parts2);
    if (exports !== null) this.mergedExports.insertSymbolMap(result, exports);
    if (members !== null) this.mergedMembers.insertSymbolMap(result, members);
    const parent = this.parentsInOtherFiles.get_2(symbol);
    if (parent !== null) this.parentsInOtherFiles.insert(result, parent);
    this.recordMergedSymbol(result, symbol);
    return result;
  }

  /** `merged.Parent = mergedParent` of `mergeSymbolTable`. */
  setParent(merged: Sym, parent: Sym): void {
    if (merged.file === parent.file) {
      this.parentsInOtherFiles.removeVecSym(merged);
      this.symbolsMut(merged.file).setParent(merged.id, parent.id);
      return;
    }
    this.parentsInOtherFiles.insert(merged, parent);
  }

  /** `symbol.Members` */
  membersInTable(sym: Sym): Vec<[SemaAtom, Sym]> {
    const table = this.mergedMembers.get_2(sym);
    if (table !== null) return vecCopied<[u32, Sym]>(table.entries.all());
    const file = sym.file;
    const bound = this.bound(sym.file);
    const all = bound.table(bound.symbol(sym.id).members);
    const vec = pinned(new Vec<[u32, Sym]>());
    vec.reserve(all.length);
    for (const item of all) vec.push([item[0], new Sym(file, item[1])]);
    return vec.moved();
  }

  /** `symbol.Members[name]` */
  member(sym: Sym, name: SemaAtom): Sym | null {
    const table = this.mergedMembers.get_2(sym);
    if (table !== null) {
      const sym = table.get(name);
      return sym !== null ? this.canonical(sym) : null;
    }
    const bound = this.bound(sym.file);
    const boundMember = bound.lookup(bound.symbol(sym.id).members, name);
    if (boundMember === null) return null;
    return this.sym(sym.file, boundMember);
  }

  /**
   * `symbol.Members != nil`. `mergeSymbol` creates the table of the target for a source that
   * has one.
   */
  hasMembersTable(sym: Sym): boolean {
    const parts = this.parts(this.canonical(sym));
    return listDeref<Sym>(parts).some(x => tableIdIsSome(this.symbol(x).members));
  }

  /** The two branches of `mergeSymbol` that report. */
  rejectMerge(target: Sym, source: Sym): void {
    const rejectedMerge = new RejectedMerge(
      target,
      source,
      this.flags(target),
      this.flags(source),
      sliceIn(listDeref(this.parts(target))),
      sliceIn(listDeref(this.parts(source))),
    );
    this.rejectedMerges.push(rejectedMerge);
  }

  /** True if `file` declares one of `rejectedMerges`. There may be thousands of those, and every file queries this. */
  hasRejectedMerges(file: FileId): boolean {
    return hashSetContains<FileId, typeof OfFileId>(this.filesWithRejectedMerges, file);
  }

  /** `symbol.Exports` */
  exportsInTable(sym: Sym): Vec<[SemaAtom, Sym]> {
    const iterator = pinned(this.eachExportInTable(sym));
    const all = pinned(new Vec<[u32, Sym]>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
    return all.moved();
  }

  /**
   * True if `mergeSymbol` adds `source` to `target` itself and reports nothing about the two. A second declaration of
   * a variable adds nothing to the first.
   */
  canMerge(target: Sym, source: Sym): boolean {
    const targetFlags = this.flags(target);
    const sourceFlags = this.flags(source);
    return (
      !this.isNonLocalAlias(target) &&
      (targetFlags & getExcludedSymbolFlags(sourceFlags)) === 0 &&
      (targetFlags & sourceFlags & SYM_FLAGS_VARIABLE) === 0
    );
  }

  /** `mergeSymbol`. Returns the symbol that the table containing `target` holds from then on. */
  mergeSymbol(target: Sym, source: Sym, unidirectional: boolean): Sym {
    // `mergeModuleAugmentation`: the one symbol of several augmentations in a file is merged once.
    if (source.equals(target) || this.getMergedSymbol(source).equals(target)) return target;
    const targetFlags = this.flags(target);
    const sourceFlags = this.flags(source);
    const isAlias = this.isNonLocalAlias(target);
    // "Assignment declarations are allowed to merge with variables, no matter what other flags they have."
    // `reportMergeSymbolError`
    if (
      (targetFlags & getExcludedSymbolFlags(sourceFlags)) !== 0 &&
      ((sourceFlags | targetFlags) & SYM_FLAGS_ASSIGNMENT) >>> 0 !== SYM_FLAGS_ASSIGNMENT
    ) {
      // If the two can't merge, the added symbol takes the name.
      this.rejectMerge(target, source);
      // A symbol that can't merge with the existing symbol of the name contributes nothing
      // to it: two classes, a class and a variable. It remains the symbol of its own
      // declarations, and the name continues to resolve to the first symbol wherever it is
      // used. Two aliases never merge, and nothing refers to a member by its name alone.
      if (!isAlias && !unidirectional && (sourceFlags & SYM_FLAGS_CLASS_MEMBER) === 0) {
        for (const part of listIntoVec<Sym>(this.parts(source)).all()) {
          // `declareModuleMember`: the `locals` of the declaring block hold an `ExportValue` symbol whose
          // `exportSymbol` is `part`, so there the name still resolves to `part` as a value.
          if (symbolIdIsSome(this.symbol(part).parent)) hashSetInsert(this.rejectedExports, part);
          else this.redirectNameTo(part, target);
        }
      }
      return target;
    }
    if ((targetFlags & SYM_FLAGS_TRANSIENT) === 0) {
      // `resolveSymbol`: a symbol merged into an alias is merged into the target of the
      // alias.
      let resolved = target;
      if (isAlias) {
        const found = this.resolveAlias(target);
        if (found !== null && found.equals(source)) return source;
        if (found !== null) {
          const flags = this.flags(found);
          if (
            (flags & getExcludedSymbolFlags(sourceFlags)) !== 0 &&
            ((sourceFlags | flags) & SYM_FLAGS_ASSIGNMENT) >>> 0 !== SYM_FLAGS_ASSIGNMENT
          ) {
            this.rejectMerge(target, source);
            return source;
          }
        }
        if (found !== null) {
          this.resolvedAtMerge.push([target, this.aliasLinks(target)]);
          resolved = found;
        } else if (!(found === null && this.mayBePropertyOfExportEquals(target))) {
          // It may be a property of a module's `export =` value, which only the type of
          // that value determines. The alias continues to refer to it.
          // If the alias can't be resolved (`unknownSymbol`), the added symbol takes the
          // name as well.
          this.recordCircularAliases(target);
          return source;
        }
      }
      target = this.cloneSymbol(resolved);
    }
    // The name resolver hides an export only if `moduleExport.Flags == SymbolFlagsAlias`, and
    // `target` has `SymbolFlagsTransient`.
    const id = target.id;
    const all = this.symbolsMut(target.file).list;
    all.room[id] = all.room[id].withFlags(((all.room[id].flags | sourceFlags) & ~SYM_FLAGS_EXPORT_ONLY) >>> 0);
    // `SetValueDeclaration(target, source.ValueDeclaration)`
    const valueDeclaration = this.valueDeclaration(target);
    const own = valueDeclaration !== null ? valueDeclaration[1] : null;
    const valueDeclaration2 = this.valueDeclaration(source);
    if (valueDeclaration2 !== null) {
      const declaration = valueDeclaration2[1];
      if (replacesValueDeclaration(own, declaration)) {
        const parts = this.parts(target);
        const syms = listDeref<Sym>(parts);
        let sum: usize = 0;
        for (const sym of syms) sum += this.symbol(sym).decls.length;
        const index = ((sum >>> 0) + this.symbol(source).valueDeclaration) >>> 0;
        this.symbolsMut(target.file).setValueDeclaration(target.id, index);
      }
    }
    const parts = pinned(listIntoVec<Sym>(this.parts(source)));
    const mergedParts: HashbrownMapEntry<
      Sym,
      Pinned<Vec<Sym>>,
      true,
      HashbrownMapHashMap<Sym, Pinned<Vec<Sym>>, typeof OfSym>
    > = this.mergedParts.entry(target);
    entryOrInsertWith<Pinned<Vec<Sym>>, Vec<Pinned<Vec<Sym>>>>(mergedParts, () => new Vec<Sym>()).add(parts.all());
    // `mergeSymbolTable(GetMembers(target), source.Members, ..)`
    const sourceMembers = pinned(this.membersInTable(source));
    if (sourceMembers.length !== 0 && !this.mergedMembers.containsKey(target)) {
      const table = pinned(SymbolMap.fromIterIn(this.membersInTable(target)));
      this.mergedMembers.insertSymbolMap(target, table);
    }
    const syms = sourceMembers.all();
    for (const [name, sourceSymbol] of syms) {
      const existing = this.mergedMembers.get_2(target)!.get(name);
      const merged = existing !== null ? this.mergeSymbol(existing, sourceSymbol, unidirectional) : this.getMergedSymbol(sourceSymbol);
      const members: HashbrownMapEntry<
        Sym,
        Pinned<SymbolMap>,
        true,
        HashbrownMapHashMap<Sym, Pinned<SymbolMap>, typeof OfSym, Records<SymbolMap>>
      > = this.mergedMembers.entry(target);
      entryOrInsertWith<Pinned<SymbolMap>, Records<SymbolMap>>(members, () => SymbolMap.newIn()).insert(name, merged);
    }
    const sourceExports = pinned(this.exportsInTable(source));
    if (sourceExports.length !== 0 || tableIdIsSome(this.symbol(target).exports)) {
      if (!target.equals(this.globalThisSymbol) && !this.mergedExports.containsKey(target)) {
        const table = pinned(SymbolMap.fromIterIn(this.exportsInTable(target)));
        this.mergedExports.insertSymbolMap(target, table);
      }
      // `mergeSymbolTable`
      const syms = sourceExports.all();
      for (const [name, sourceSymbol] of syms) {
        const existing = this.exportsOfTransientSymbol(target).get(name);
        const merged = existing !== null ? this.mergeSymbol(existing, sourceSymbol, unidirectional) : this.getMergedSymbol(sourceSymbol);
        // "If a merge was performed on the target symbol, set its parent to the merged
        // parent that initiated the merge of its exports."
        if (existing !== null && !target.equals(this.globalThisSymbol) && (this.flags(merged) & SYM_FLAGS_TRANSIENT) !== 0)
          this.setParent(merged, target);
        this.exportsOfTransientSymbol(target).insert(name, merged);
      }
    }
    if (!unidirectional) this.recordMergedSymbol(target, source);
    return target;
  }

  /**
   * Names are looked up in the table the two symbols were meant to share, which holds `target`.
   * The binder resolved the names in the file of `rejectedSymbol` to `rejectedSymbol`. Those names get a
   * placeholder symbol for `target` there, and the declarations of `rejectedSymbol` keep their symbol.
   */
  redirectNameTo(rejectedSymbol: Sym, target: Sym): void {
    const moduletrees = this.modules.room[rejectedSymbol.file].treesMut();
    const bound = moduletrees.bound;
    const placeholder = bound.symbols.len() >>> 0;
    const symbol = bound.symbol(rejectedSymbol.id);
    const { name, parent } = symbol;
    const symbol2 = new BindSymbol(
      name,
      SYM_FLAGS_MERGED,
      /* decls */ [],
      /* valueDeclaration */ 0xffffffff,
      parent,
      /* exports */ TABLE_ID_NONE,
      /* members */ TABLE_ID_NONE,
      /* exportSymbol */ SYMBOL_ID_NONE,
    );
    bound.symbols.push(symbol2);
    this.placeholders.push([rejectedSymbol, placeholder]);
    this.mergedSymbols.insert(new Sym(rejectedSymbol.file, placeholder), target);
  }

  /**
   * Records the aliases that `resolveAlias(start)` found to be circular, a result that must
   * persist after the merge.
   */
  recordCircularAliases(start: Sym): void {
    let alias = start;
    while (this.isNonLocalAlias(alias)) {
      const links = this.aliasLinks(alias);
      if (links.isCircular) {
        if (this.circularAtMerge.all().some(x => x[0].equals(alias))) return;
        this.circularAtMerge.push([alias, links]);
      }
      const next = links.immediateTarget;
      if (next !== null && (links.isCircular || !next.equals(alias))) alias = next;
      else return;
    }
  }

  module(file: FileId): Pinned<Module> {
    return this.modules.room[file].module.module;
  }

  /** `GetSourceFileFromReference` for a `/// <reference path>` in `origin`. */
  sourceFileFromReference(origin: FileId, referenceText: Bytes): FileId | null {
    const name = pinned(referencedPath(referenceText, this.module(origin).path.pretty));
    if (hasExtension(name.bytes())) {
      const isCaseSensitive = this.isCaseSensitive;
      if (unsupportedExtensionError(this.options, name.bytes(), isCaseSensitive) !== null) return null;
      return this.byPath.get(name.bytes());
    }
    const all = supportedExtensions(this.options)[0];
    let found: u32 | null = null;
    for (const item of all) {
      const concat2 = this.byPath.get(concat(name.bytes(), item).bytes());
      if (concat2 !== null) {
        found = concat2;
        break;
      }
    }
    return found;
  }

  /** `GetSourceOfProjectReferenceIfOutputIncluded` */
  sourceOfProjectReferenceIfOutputIncluded(file: FileId): Bytes {
    "use inline";
    const module = this.module(file);
    if (atomIsSome(module.projectReferenceSource)) return this.atoms.bytes(module.projectReferenceSource);
    return module.path.pretty;
  }

  /** `GetOutputPathsFor(file).DeclarationFilePath()` */
  declarationFilePath(file: FileId): Buf {
    "use inline";
    return declarationEmitOutputFilePath(this.options, this.module(file).path.pretty, this.commonSourceDirectory, this.isCaseSensitive);
  }

  trees(file: FileId): ModuleTrees {
    "use inline";
    return this.modules.room[file].trees();
  }

  hir(file: FileId): Pinned<FileInInArena> {
    "use inline";
    return this.trees(file).hir;
  }

  bound(file: FileId): Pinned<BoundInInArena> {
    "use inline";
    return this.trees(file).bound;
  }

  symbol(sym: Sym): BindSymbol {
    "use inline";
    return this.modules.room[sym.file].trees().bound.symbol(sym.id);
  }

  sym(file: FileId, id: SymbolId): Sym {
    return this.canonical(new Sym(file, id));
  }

  symIn(bound: Pinned<BoundInInArena>, file: FileId, id: SymbolId): Sym {
    "use inline";
    const sym = new Sym(file, id);
    if ((bound.symbol(id).flags & SYM_FLAGS_MERGED) !== 0) return this.wholeOf(sym);
    return sym;
  }

  /**
   * `getMergedSymbol`, applied repeatedly until it reaches a fixed point. A clone can be cloned
   * again, and tsgo reaches the last one by calling it at each layer (`resolveEntityName`,
   * `getSymbolOfDeclaration`, `getTypeFromClassOrInterfaceReference`).
   */
  canonical(sym: Sym): Sym {
    if ((this.symbol(sym).flags & SYM_FLAGS_MERGED) !== 0) return this.wholeOf(sym);
    return sym;
  }

  /** `canonical` of a symbol that is `MERGED`. */
  wholeOf(sym: Sym): Sym {
    const whole = this.memo.whole.lookUp(sym);
    if (whole !== undefined && whole !== null) return whole;
    let whole2 = sym;
    for (let i = 0; i < 32; i++) {
      const next = this.mergedSymbols.get_2(whole2);
      if (next !== null) whole2 = next;
      else break;
    }
    return whole2;
  }

  flags(sym: Sym): SymFlags {
    "use inline";
    return this.symbol(sym).flags;
  }

  /** Returns every declaration of `sym`, which is canonical. The list is cached permanently if there are several. */
  declsOf(sym: Sym): List<[FileId, Decl]> {
    "use inline";
    const symbol = this.symbol(sym);
    if ((symbol.flags & SYM_FLAGS_MERGED) === 0) {
      if (symbol.decls.length === 0) return { kind: ListKind.Permanent, value: [] };
      if (symbol.decls.length === 1) {
        const decl = symbol.decls[0];
        return { kind: ListKind.One, value: [sym.file, decl] };
      }
    }
    return this.severalDeclsOf(sym);
  }

  severalDeclsOf(sym: Sym): List<[FileId, Decl]> {
    "use noinline";
    const cachedDecls = this.memo.decls.get(sym);
    if (cachedDecls !== null) return { kind: ListKind.Permanent, value: cachedDecls };
    // `link` hasn't reached it yet.
    const decls = pinned(new Vec<[u32, Decl]>());
    this.collectDecls(sym, decls);
    return { kind: ListKind.Own, value: decls.all() };
  }

  /** Adds every declaration of `sym` to `decls`. */
  collectDecls(sym: Sym, decls: Pinned<Vec<[FileId, Decl]>>): void {
    for (const part of listDeref<Sym>(this.parts(sym))) {
      for (const decl of this.symbol(part).decls) decls.push([part.file, decl]);
    }
  }

  /** `symbol.Exports[name]`, as stored in the table. */
  exportInTable(sym: Sym, name: SemaAtom): Sym | null {
    const bound = this.bound(sym.file);
    const symbol = bound.symbol(sym.id);
    if ((symbol.flags & SYM_FLAGS_MERGED) !== 0) {
      const table = this.mergedExportsOf(sym);
      if (table !== null) return table.get(name);
      const target = this.targetOfModuleClone(sym);
      if (target !== null) return this.exportInTable(target, name);
    }
    const file = sym.file;
    const id = bound.lookup(symbol.exports, name);
    if (id === null) return null;
    return new Sym(file, id);
  }

  /** `SkipTypeChecking` */
  skipsTypeChecking(file: FileId): boolean {
    const module = this.module(file);
    const options = this.options;
    const facts = module.facts;
    const holds =
      options.noCheck ||
      (options.skipLibCheck && facts.kind === FileKind.Declaration) ||
      (options.skipDefaultLibCheck && module.isLib) ||
      !(facts.checkDirective ?? (!facts.isJs || options.checkJs !== false));
    return holds;
  }

  export(sym: Sym, name: SemaAtom): Sym | null {
    const bound = this.bound(sym.file);
    const symbol = bound.symbol(sym.id);
    if ((symbol.flags & SYM_FLAGS_MERGED) === 0) {
      const file = sym.file;
      const id = bound.lookup(symbol.exports, name);
      if (id === null) return null;
      return this.isMerged ? this.symIn(bound, file, id) : new Sym(file, id);
    }
    const found = this.exportInTable(sym, name);
    if (found === null) return null;
    // `getExportsOfModule` returns the symbols as stored in the table, and `mergeSymbol` clones
    // one that isn't transient.
    return this.isMerged ? this.canonical(found) : found;
  }

  /** The names that `sym` exports directly. */
  exports(sym: Sym): Vec<[SemaAtom, Sym]> {
    const iterator = pinned(this.eachExport(sym));
    const all = pinned(new Vec<[u32, Sym]>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
    return all.moved();
  }

  /** `exports`, as an iterator. */
  eachExport(sym: Sym): Exports {
    "use inline";
    // Like `export`: during the symbol merge, as stored in the table.
    return this.eachExportAs(sym, !this.isMerged);
  }

  /** `symbol.Exports` */
  eachExportInTable(sym: Sym): Exports {
    return this.eachExportAs(sym, true);
  }

  eachExportAs(sym: Sym, isAsInTable: boolean): Exports {
    const sym2 = this.holderOfExports(sym);
    const bound = this.bound(sym2.file);
    const symbol = bound.symbol(sym2.id);
    // `null`: the exports recorded by the binder.
    const merged = (symbol.flags & SYM_FLAGS_MERGED) !== 0 ? this.mergedExportsOf(sym2) : null;
    const own: Lasting<[SemaAtom, SymbolId][]> = merged !== null ? [] : bound.table(symbol.exports);
    const file = sym2.file;
    const all: Lasting<[u32, Sym][]> = merged !== null ? merged.entries.all() : [];
    return new Exports(/* files */ this, file, own, /* merged */ all, isAsInTable);
  }

  /**
   * `moduleSymbol.ValueDeclaration.Locals()[name]`: a local declaration of the file, or of the
   * first `declare module "m"`.
   */
  localOfModule(module: Sym, name: SemaAtom): Sym | null {
    const all = listDeref<[FileId, Decl]>(this.declsOf(module));
    if (all.length === 0) return null;
    const [of, decl] = all[0];
    const bound = this.bound(of);
    let scope: usize;
    if (decl.kind === DeclKind.File) {
      scope = 0;
    } else if (decl.kind === DeclKind.Module) {
      const m = decl.value;
      const list = bound.moduleScope;
      scope = (list !== null ? list.all() : [])[m];
    } else {
      return null;
    }
    if (scope >= bound.scopes.length) return null;
    const local = bound.lookup(bound.scopes[scope].locals, name);
    if (local === null) return null;
    return this.sym(of, local);
  }

  /** `symbol.ValueDeclaration` */
  valueDeclaration(sym: Sym): [FileId, Decl] | null {
    "use inline";
    const symbol = this.symbol(sym);
    const index = symbol.valueDeclaration;
    if ((symbol.flags & SYM_FLAGS_MERGED) !== 0) return this.valueDeclarationOfMerged(sym, index);
    return index < symbol.decls.length ? [sym.file, symbol.decls[index]] : null;
  }

  valueDeclarationOfMerged(sym: Sym, index: usize): [FileId, Decl] | null {
    "use noinline";
    // The symbol has no value declaration. An interface can have thousands of parts.
    if (index === 0xffffffff) return null;
    for (const part of listDeref<Sym>(this.parts(sym))) {
      const decls = this.symbol(part).decls;
      if (index < decls.length) {
        const decl = decls[index];
        return [part.file, decl];
      }
      index -= decls.length;
    }
    return null;
  }

  parts(sym: Sym): List<Sym> {
    if ((this.symbol(sym).flags & SYM_FLAGS_MERGED) !== 0) {
      const parts = this.mergedParts.get_2(sym);
      if (parts !== null) return { kind: ListKind.Permanent, value: parts.all() };
      // `slices.Clone(symbol.Declarations)`
      const created = this.transientSymbol(sym);
      if (created !== null) return this.parts(created.target);
    }
    return { kind: ListKind.One, value: sym };
  }

  /**
   * The global names: what a name can resolve to if no scope of its file declares it. Sorted by name. Returns `null`
   * if an entry of `types` isn't installed, since what it declares is unknown.
   */
  globalNames(): Pinned<Vec<GlobalName>> | null {
    if (this.programErrors.some(x => x.code === 2688)) return null;
    const names = pinned(roomy<GlobalName>(this.globals.entries.length));
    const all = this.globals.entries.all();
    for (const [name, symbol] of all) {
      const text = this.atoms.bytes(name);
      // An ambient module is listed with its quotes, and the binder's internal names start
      // with a byte that no source text has.
      if (text.length === 0 || (text.length > 0 && (text[0] === 34 || text[0] === 39 || text[0] === 254))) continue;
      const symbol2 = this.canonical(symbol);
      const flags = this.symbolFlags(symbol2);
      const bytes = kept(text);
      const isValue = (flags & SYM_FLAGS_VALUE) !== 0;
      const isType = (flags & (SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE)) !== 0;
      const syms = listDeref<Sym>(this.parts(symbol2));
      let isWritable: boolean = false;
      for (const sym of syms) {
        const module = this.module(sym.file);
        if (!module.isLib && !module.isFromExternalLibrary && !contains(module.path.pretty, letters("/node_modules/"))) {
          const flags = this.flags(sym);
          if ((flags & SYM_FLAGS_VARIABLE) !== 0 && (flags & SYM_FLAGS_CONST) === 0) {
            isWritable = true;
            break;
          }
        }
      }
      names.push(new GlobalName(/* name */ bytes, isValue, isType, isWritable));
    }
    sortPart(names.room, 0, names.length, (x, y) => orderOfBytes(x.name, y.name));
    return names;
  }

  global(name: SemaAtom, meaning: SymFlags): Sym | null {
    "use inline";
    const sym = this.globals.get(name);
    if (sym === null) return null;
    return this.means(sym, meaning) ? sym : null;
  }

  globalType(name: SemaAtom): GlobalType {
    const symbol = this.global(name, SYM_FLAGS_TYPE);
    const generic = SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE;
    const generic2 = symbol !== null && (this.flags(symbol) & generic) !== 0 ? symbol : null;
    const arity = generic2 !== null ? this.typeArgumentArity(generic2)[1] : null;
    return new GlobalType(symbol, arity !== null ? Math.min(arity, 254) : 255);
  }

  /** `getGlobalTypeSymbol` */
  globalTypeSymbol(name: SemaAtom): Sym | null {
    "use inline";
    if (name < this.globalTypes.length) {
      const known = this.globalTypes[name];
      return known.symbol;
    }
    return this.global(name, SYM_FLAGS_TYPE);
  }

  /**
   * `getGlobalType`: the global class or interface `name` that has `arity` type parameters.
   * `Err`: the error it reports with `reportErrors`, at `globalTypeDeclaration` of the symbol
   * with that name. 2318 isn't reported in any file.
   */
  getGlobalType(name: SemaAtom, arity: usize): Sym | ThrownU32AndOptionSym {
    let global: GlobalType;
    if (name < this.globalTypes.length) {
      const known = this.globalTypes[name];
      global = known;
    } else {
      global = this.globalType(name);
    }
    const symbol = global.symbol;
    if (symbol === null) return new ThrownU32AndOptionSym([2318, null]);
    if (symbol !== null && global.arity === 255) return new ThrownU32AndOptionSym([2316, symbol]);
    if (symbol !== null && (global.arity as usize) !== arity) return new ThrownU32AndOptionSym([2317, symbol]);
    if (symbol === null) unreachable();
    return symbol;
  }

  /** `getGlobalType` without `reportErrors`. */
  globalTypeOfArity(name: SemaAtom, arity: usize): Sym | null {
    "use inline";
    const globalType = this.getGlobalType(name, arity);
    if (globalType instanceof ThrownU32AndOptionSym) return null;
    return globalType;
  }

  /** `getGlobalTypeDeclaration` */
  globalTypeDeclaration(symbol: Sym): [FileId, Decl] | null {
    const declarations = this.declsOf(symbol);
    const found =
      listDeref<[FileId, Decl]>(declarations).find(([, x]) => {
        return x.kind === DeclKind.Class || x.kind === DeclKind.Interface || x.kind === DeclKind.Enum || x.kind === DeclKind.Alias;
      }) ?? null;
    return found;
  }

  /** True if `file` contains a conditional or a mapped type node. */
  hasConditionalOrMappedType(file: FileId): boolean {
    return this.module(file).hasConditionalOrMappedType;
  }

  /** The type parameter list of a symbol with exactly one declaration. */
  onlyTypeParamList(sym: Sym): [FileId, Span<TypeParamId>] | null {
    const trees = this.trees(sym.file);
    const hir = trees.hir;
    const symbol = trees.bound.symbol(sym.id);
    if (symbol.decls.length !== 1) return null;
    const decl = symbol.decls[0];
    if ((symbol.flags & SYM_FLAGS_MERGED) !== 0) return null;
    let params: Span<TypeParamId>;
    switch (decl.kind) {
      case DeclKind.Class: {
        const c = decl.value;
        params = hir.classes[c].typeParams;
        break;
      }
      case DeclKind.Interface: {
        const i = decl.value;
        params = hir.interfaces[i].typeParams;
        break;
      }
      case DeclKind.Alias: {
        const a = decl.value;
        params = hir.aliases[a].typeParams;
        break;
      }
      default:
        params = EMPTY_SPAN;
    }
    return [sym.file, params];
  }

  /** The type parameter lists of the declarations of a class, an interface or an alias. */
  typeParamLists(sym: Sym, lists: Pinned<Vec<[FileId, Span<TypeParamId>]>>): void {
    if ((this.flags(sym) & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE | SYM_FLAGS_TYPE_ALIAS)) === 0) return;
    const all = listDeref<[FileId, Decl]>(this.declsOf(sym));
    for (const [file, decl] of all) {
      let typeParams: Span<TypeParamId>;
      switch (decl.kind) {
        case DeclKind.Class:
          typeParams = this.hir(file).classes[decl.value].typeParams;
          break;
        case DeclKind.Interface:
          typeParams = this.hir(file).interfaces[decl.value].typeParams;
          break;
        case DeclKind.Alias:
          typeParams = this.hir(file).aliases[decl.value].typeParams;
          break;
        default:
          continue;
      }
      lists.push([file, typeParams]);
    }
  }

  /** Each with its owner, see `typeParamOwner`. */
  typeParamListsAndOwners(sym: Sym): Vec<[FileId, Span<TypeParamId>, [boolean, u32]]> {
    return this.typeParamListsWith(sym, (file: FileId, decl: Decl): [boolean, u32] => this.typeParamOwner(sym, file, decl));
  }

  /** The minimum and maximum number of type arguments of a reference to `sym`. */
  typeArgumentArity(sym: Sym): [usize, usize] {
    const list = this.onlyTypeParamList(sym);
    if (list !== null) return this.arityOfTypeParamLists([list]);
    const lists = pinned(new Vec<[u32, Span<TypeParamId>]>(192));
    this.typeParamLists(sym, lists);
    if (this.canHaveSeveralTypeParamOwners(sym, lists.all())) return this.typeArgumentArityByOwners(sym);
    return this.arityOfTypeParamLists(lists.all());
  }

  typeArgumentArityByOwners(sym: Sym): [usize, usize] {
    "use noinline";
    return this.arityOfTypeParamListsWithOwners(this.typeParamListsAndOwners(sym).all());
  }

  arityOfTypeParamLists(lists: Lasting<[FileId, Span<TypeParamId>][]>): [usize, usize] {
    if (lists.every(x => x[1].isEmpty())) return [0, 0];
    // In a single list a type parameter without a name is its own symbol.
    const isSingleList = lists.length === 1;
    // `appendTypeParameters`, `getMinTypeArgumentCount`, `hasTypeParameterDefault`: type
    // parameters with the same name are one symbol, even within one list (`<T, T>`), and it has
    // a default if any of its declarations has one.
    const all = pinned(new Vec<[u32, boolean]>(64));
    for (const [file, params] of lists) {
      const hir = this.hir(file);
      const from = params.start;
      const end = (params.start + params.len) >>> 0;
      for (let i = from; i < end; i++) {
        const tp = typeParamIdFrom(i);
        const hasDefault = typeNodeIdIsSome(hir.typeParams[tp].default_);
        const name = hir.typeParams[tp].name;
        const isNamed = !isSingleList || (name !== ATOM_NONE && name !== empty);
        const all2 = all.all();
        let seen: One<[u32, boolean]> | null = null;
        for (let i2 = 0; i2 < all2.length; i2++) {
          if (isNamed && all2[i2][0] === name) {
            seen = oneOf(all2, i2);
            break;
          }
        }
        if (seen !== null) seen[0] = [seen[0][0], either(seen[0][1], hasDefault)];
        else all.push([name, hasDefault]);
      }
    }
    const all2 = all.all();
    const lastPosition = lastPositionFrom(0, all2.length, i => !all2[i][1]);
    return [lastPosition !== null ? lastPosition + 1 : 0, all.length];
  }

  arityOfTypeParamListsWithOwners(lists: Lasting<[FileId, Span<TypeParamId>, [boolean, u32]][]>): [usize, usize] {
    if (lists.every(x => x[1].isEmpty())) return [0, 0];
    // In a single list a type parameter without a name is its own symbol.
    const isSingleList = lists.length === 1;
    // `appendTypeParameters`, `getMinTypeArgumentCount`, `hasTypeParameterDefault`: type
    // parameters with the same name and owner are one symbol, even within one list (`<T, T>`),
    // and it has a default if any of its declarations has one.
    const all = pinned(new Vec<[u32, [boolean, u32], boolean]>(64));
    for (const [file, params, owner] of lists) {
      const hir = this.hir(file);
      const from = params.start;
      const end = (params.start + params.len) >>> 0;
      for (let i = from; i < end; i++) {
        const tp = typeParamIdFrom(i);
        const hasDefault = typeNodeIdIsSome(hir.typeParams[tp].default_);
        const name = hir.typeParams[tp].name;
        const isNamed = !isSingleList || (name !== ATOM_NONE && name !== empty);
        const all2: Lasting<[u32, [boolean, u32], boolean][]> = all.all();
        let found: One<[u32, [boolean, u32], boolean]> | null = null;
        for (let i2 = 0; i2 < all2.length; i2++) {
          if (isNamed && all2[i2][0] === name && all2[i2][1][0] === owner[0] && all2[i2][1][1] === owner[1]) {
            found = oneOf<[u32, [boolean, u32], boolean]>(all2, i2);
            break;
          }
        }
        const seen: One<[u32, [boolean, u32], boolean]> | null = found;
        if (seen !== null) {
          seen[0] = [seen[0][0], seen[0][1], either(seen[0][2], hasDefault)];
        } else {
          all.push([name, owner, hasDefault]);
        }
      }
    }
    const all2: Lasting<[u32, [boolean, u32], boolean][]> = all.all();
    const lastPosition: usize | null = lastPositionFrom(0, all2.length, i => !all2[i][2]);
    return [lastPosition !== null ? lastPosition + 1 : 0, all.length];
  }

  /** `getParentOfSymbol` */
  parentOfSymbol(sym: Sym): Sym | null {
    const symbol = this.symbol(sym);
    // `mergeSymbolTable` only sets the parent of a transient symbol.
    if ((symbol.flags & SYM_FLAGS_TRANSIENT) !== 0) {
      const parent = this.parentsInOtherFiles.get_2(sym);
      if (parent !== null) return this.canonical(parent);
    }
    const parent = symbol.parent;
    return symbolIdIsSome(parent) ? this.sym(sym.file, parent) : null;
  }

  /**
   * The raw `symbol.Parent` field, unlike `getParentOfSymbol`, which returns the merged parent. `mergeSymbolTable`
   * only re-parents symbols that were actually merged. A symbol that exists only in the source table keeps its
   * parent, for example the `declare module "m"` block that contains it.
   */
  symbolParent(sym: Sym): Sym | null {
    const parent = this.parentsInOtherFiles.get_2(sym);
    if (parent !== null) return parent;
    const file = sym.file;
    const id = this.symbol(sym).parent;
    if (symbolIdIsSome(id)) return new Sym(file, id);
    // `cloneTypeAsModuleType`: `result.Parent = symbol.Parent`. `combineValueAndTypeSymbols`:
    // that of the type symbol, if the value symbol has none.
    const created = this.transientSymbol(sym);
    if (created === null) return null;
    return this.symbolParent(created.target);
  }

  /** `getExportSymbolOfValueSymbolIfExported` */
  exportSymbolOfValueSymbolIfExported(sym: Sym): Sym {
    const exported = this.bound(sym.file).exportSymbolOfValueSymbolIfExported(sym.id);
    return this.sym(sym.file, exported);
  }

  /**
   * The arguments `decl` passes to `getExternalModuleMember`, if it is `import { a }`, `export {
   * a } from` or `const { a } = require(..)`: the module specifier, its resolution mode
   * (`getModeForUsageLocation`), and the name.
   */
  externalModuleMemberOf(file: FileId, decl: Decl): [SemaAtom, ResolutionMode, SemaAtom] | null {
    if (!(decl.kind === DeclKind.ImportSpec || decl.kind === DeclKind.ExportSpec || decl.kind === DeclKind.Require)) return null;
    const module = this.modules.room[file];
    const trees = module.trees();
    const { hir, bound } = trees;
    switch (decl.kind) {
      case DeclKind.ImportSpec: {
        const s = decl.value;
        const import_ = hir.imports[hir.importSpecs[s].import_];
        const specifiedMode = import_.mode;
        const mode = specifiedMode === ResolutionMode.None ? module.module.module.defaultMode : specifiedMode;
        const name = hir.importSpecs[s].isNameMissing() ? ATOM_NONE : hir.importSpecs[s].imported;
        return [import_.spec, mode, name];
      }
      case DeclKind.ExportSpec: {
        const s = decl.value;
        const export_ = hir.exports[hir.exportSpecs[s].export_];
        const specifiedMode = export_.mode;
        const mode = specifiedMode === ResolutionMode.None ? module.module.module.defaultMode : specifiedMode;
        return export_.hasModuleSpecifier ? [export_.spec, mode, hir.exportSpecs[s].local] : null;
      }
      case DeclKind.Require: {
        const pat = decl.value;
        const requiredBy = bound.requiredBy(hir, pat);
        if (requiredBy === null) return null;
        const [spec, name] = requiredBy;
        const modeOfRequire = this.modeOfRequire(file);
        if (name === null) return null;
        return [spec, modeOfRequire, name];
      }
      default:
        return null;
    }
  }

  /** `GetLocalSymbolForExportDefault(symbol).Name` */
  nameOfLocalSymbolForExportDefault(symbol: Sym): SemaAtom | null {
    const declarations = this.declsOf(symbol);
    const all = listDeref<[FileId, Decl]>(declarations);
    if (all.length === 0) return null;
    const [file, first] = all[0];
    // `isExportDefaultSymbol`
    const modifiers = this.bound(file).modifierFlags(this.hir(file), first);
    if ((modifiers & FLAGS_DEFAULT) === 0) return null;
    // `declareModuleMember`: "No local symbol for an unnamed default!"
    const decls = listDeref<[FileId, Decl]>(declarations);
    let found: u32 | null = null;
    for (const [file, declaration] of decls) {
      const hir = this.hir(file);
      let name: SemaAtom;
      switch (declaration.kind) {
        case DeclKind.Fn: {
          const it = declaration.value;
          name = hir.fns[it].name;
          break;
        }
        case DeclKind.Class: {
          const it = declaration.value;
          name = hir.classes[it].name;
          break;
        }
        case DeclKind.Interface: {
          const it = declaration.value;
          name = hir.interfaces[it].name;
          break;
        }
        default:
          name = ATOM_NONE;
      }
      if (atomIsSome(name)) {
        found = name;
        break;
      }
    }
    return found;
  }

  /**
   * `NameResolver.Resolve`. `lookup`: `NameResolver.Lookup`, which receives the table, its entry
   * for `name`, and the meaning.
   */
  resolveWith(
    file: FileId,
    scope: ScopeId,
    name: SemaAtom,
    meaning: SymFlags,
    reportsErrors: boolean,
    lookup: (a: SymbolTable, b: Sym | null, c: SymFlags) => Sym | null,
  ): Sym | null | ThrownU32AndMemberId {
    "use inline";
    const result = this.resolveInTables(file, scope, name, meaning, reportsErrors, true, lookup);
    if (result instanceof ThrownU32AndMemberId) return result;
    return result;
  }

  resolveInTables(
    file: FileId,
    scope: ScopeId,
    name: SemaAtom,
    meaning: SymFlags,
    reportsErrors: boolean,
    looksUpMissingNames: boolean,
    lookup: (a: SymbolTable, b: Sym | null, c: SymFlags) => Sym | null,
  ): Sym | null | ThrownU32AndMemberId {
    const bound = this.bound(file);
    // `lastLocation`: the kind of the scope the search has just left.
    let from: ScopeKind = { kind: ScopeKindTag.Block };
    while (scopeIdIsSome(scope)) {
      const s = bound.scopes[scope];
      const holds =
        (meaning & SYM_FLAGS_TYPE_PARAMETER) !== 0 &&
        (s.kind.kind === ScopeKindTag.StaticMember ||
          s.kind.kind === ScopeKindTag.ComputedName ||
          s.kind.kind === ScopeKindTag.BaseExpression);
      if (holds) {
        const typeParameterOutOfReach = bound.typeParameterOutOfReach(scope);
        if (typeParameterOutOfReach !== null) {
          const [code, container] = typeParameterOutOfReach;
          const locals = bound.scopes[container].locals;
          const boundLookup = bound.lookup(locals, name);
          const tableEntry = boundLookup !== null ? this.symIn(bound, file, boundLookup) : null;
          const table: SymbolTable = { kind: SymbolTableKind.Locals, first: file, second: container };
          if ((tableEntry !== null || looksUpMissingNames) && lookup(table, tableEntry, SYM_FLAGS_TYPE_PARAMETER) !== null)
            return new ThrownU32AndMemberId([code, MEMBER_ID_NONE]);
        }
      }
      if (reportsErrors) {
        const kind = s.kind;
        if (kind.kind === ScopeKindTag.PropertyDeclaration || kind.kind === ScopeKindTag.PropertyType) {
          const invalid = bound.propertyWithInvalidInitializer(scope, name, meaning);
          if (invalid !== null) {
            // Nil, regardless of what is found. The most recently recorded property, the
            // outermost, is the one the error refers to.
            const outer = this.resolveInTables(file, s.parent, name, meaning, true, looksUpMissingNames, lookup);
            let e: ThrownU32AndMemberId;
            let memberId: [u32, MemberId] | null;
            if (outer instanceof ThrownU32AndMemberId) {
              e = outer;
              memberId = e.error;
            } else {
              memberId = null;
            }
            return new ThrownU32AndMemberId(memberId ?? invalid);
          }
        }
      }
      // The `infer`s of a conditional type are visible from its true branch, not from the
      // `extends` clause that declares them.
      let tableEntry: Sym | null;
      if (from.kind === ScopeKindTag.Extends) {
        tableEntry = null;
      } else {
        const lookup = bound.lookup(s.locals, name);
        tableEntry = lookup !== null ? this.symIn(bound, file, lookup) : null;
      }
      if (from.kind !== ScopeKindTag.Extends && (tableEntry !== null || looksUpMissingNames)) {
        const isExportValueOnly = tableEntry !== null && hashSetContains(this.rejectedExports, tableEntry);
        // `meaning&ast.SymbolFlagsType`: a type parameter of a class or an interface shares
        // a symbol with the member of the same name, which isn't in scope.
        const kind = s.kind;
        const isTypeParameter =
          (kind.kind === ScopeKindTag.Class || kind.kind === ScopeKindTag.Interface) &&
          tableEntry !== null &&
          (this.flags(tableEntry) & SYM_FLAGS_TYPE_PARAMETER) !== 0;
        const meaning2 = isExportValueOnly
          ? (meaning & SYM_FLAGS_VALUE) >>> 0
          : !isExportValueOnly && isTypeParameter
            ? (meaning & SYM_FLAGS_TYPE) >>> 0
            : meaning;
        const sym = lookup({ kind: SymbolTableKind.Locals, first: file, second: scope }, tableEntry, meaning2);
        if (sym !== null && bound.isVisibleFrom(from, this.flags(sym), meaning2)) return sym;
      }
      // The exports of a module, a namespace or an enum are in scope inside it, wherever they
      // were declared. `default` isn't a name.
      if (symbolIdIsSome(s.symbol) && name !== KNOWN_default) {
        // Enum members are in scope in the enum, but not in a namespace merged with it.
        const visible =
          s.kind.kind === ScopeKindTag.Enum ? (meaning & SYM_FLAGS_ENUM_MEMBER) >>> 0 : (meaning & SYM_FLAGS_MODULE_MEMBER) >>> 0;
        const ofScope = bound.symbol(s.symbol);
        const isWhole = (ofScope.flags & SYM_FLAGS_MERGED) === 0;
        const container = isWhole ? new Sym(file, s.symbol) : this.wholeOf(new Sym(file, s.symbol));
        // "First see if the module has an export default and if the local name of that export default matches."
        const f = (name: SemaAtom): Sym | null => {
          if (!isWhole) return this.export(container, name);
          const id = bound.lookup(ofScope.exports, name);
          if (id === null) return null;
          return this.isMerged ? this.symIn(bound, file, id) : new Sym(file, id);
        };
        const default_ = f(KNOWN_default);
        if (
          default_ !== null &&
          (this.flags(default_) & meaning) !== 0 &&
          this.nameOfLocalSymbolForExportDefault(default_) === name &&
          bound.isExternalModule(this.hir(file), scope)
        )
          return default_;
        const f2 = (name: SemaAtom): Sym | null => {
          if (!isWhole) return this.export(container, name);
          const id = bound.lookup(ofScope.exports, name);
          if (id === null) return null;
          return this.isMerged ? this.symIn(bound, file, id) : new Sym(file, id);
        };
        const tableEntry = f2(name);
        // There, an entry that only an export specifier created isn't in scope. That is
        // decided before the alias is resolved, because its target may be the very name
        // being resolved.
        const isPurelyAnExportSpecifier =
          tableEntry !== null && (this.flags(tableEntry) & SYM_FLAGS_EXPORT_ONLY) !== 0 && bound.isExternalModule(this.hir(file), scope);
        // A symbol found in the exports of a CommonJS module is only in scope if it is a type.
        const isCommonjs = s.kind.kind === ScopeKindTag.File && bound.commonjsIndicator !== null;
        if (!isPurelyAnExportSpecifier && (tableEntry !== null || looksUpMissingNames)) {
          const sym = lookup({ kind: SymbolTableKind.Exports, value: container }, tableEntry, visible);
          if (sym !== null && !(isCommonjs && (this.flags(sym) & SYM_FLAGS_TYPE) === 0)) return sym;
        }
      }
      // The name of a method or an accessor is a child of it: its locals are searched. From
      // there `useResult` is false for a type and for a function scoped variable.
      const kind = s.kind;
      if (kind.kind === ScopeKindTag.FunctionName) {
        const f = kind.value;
        const function_ = bound.fns[f].scope;
        const locals = bound.scopes[function_].locals;
        const boundLookup = bound.lookup(locals, name);
        const tableEntry: Sym | null = boundLookup !== null ? this.symIn(bound, file, boundLookup) : null;
        if (tableEntry !== null || looksUpMissingNames) {
          const sym = lookup({ kind: SymbolTableKind.Locals, first: file, second: function_ }, tableEntry, meaning);
          if (sym !== null) {
            const flags = this.flags(sym);
            const isFunctionScoped = (meaning & flags & SYM_FLAGS_VARIABLE) !== 0 && (flags & SYM_FLAGS_FUNCTION_SCOPED_VARIABLE) !== 0;
            if ((meaning & flags & SYM_FLAGS_TYPE) === 0 && !isFunctionScoped) return sym;
          }
        }
      }
      from = s.kind;
      scope = s.parent;
    }
    const tableEntry: Sym | null = this.globals.get(name);
    if (!(tableEntry !== null || looksUpMissingNames)) return null;
    return lookup({ kind: SymbolTableKind.Globals }, tableEntry, meaning);
  }

  typeParamListsWith(sym: Sym, owner: (a: FileId, b: Decl) => [boolean, u32]): Vec<[FileId, Span<TypeParamId>, [boolean, u32]]> {
    "use inline";
    const lists = pinned(new Vec<[u32, Span<TypeParamId>, [boolean, u32]]>(320));
    const generic = SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE | SYM_FLAGS_TYPE_ALIAS;
    if ((this.flags(sym) & generic) === 0) return lists.moved();
    const all = listDeref<[FileId, Decl]>(this.declsOf(sym));
    for (const [file, decl] of all) {
      let typeParams: Span<TypeParamId>;
      switch (decl.kind) {
        case DeclKind.Class: {
          const c = decl.value;
          typeParams = this.hir(file).classes[c].typeParams;
          break;
        }
        case DeclKind.Interface: {
          const i = decl.value;
          typeParams = this.hir(file).interfaces[i].typeParams;
          break;
        }
        case DeclKind.Alias: {
          const a = decl.value;
          typeParams = this.hir(file).aliases[a].typeParams;
          break;
        }
        default:
          continue;
      }
      lists.push([file, typeParams, owner(file, decl)]);
    }
    return lists.moved();
  }

  /**
   * Whether the declarations that `lists` are of, all of `sym`, can own their type parameters
   * separately. Those of a merged symbol, whose lists can be in several files, don't.
   */
  canHaveSeveralTypeParamOwners(sym: Sym, lists: Lasting<[FileId, Span<TypeParamId>][]>): boolean {
    "use inline";
    return (
      lists.length > 1 &&
      lists.every(x => x[0] === sym.file) &&
      lists.some(x => !x[1].isEmpty()) &&
      (this.flags(sym) & SYM_FLAGS_MERGED) === 0
    );
  }

  /**
   * Type parameters with the same name are one symbol if they have the same owner: those of the
   * class and interface declarations of one symbol, not those of an exported declaration and a
   * local one, and not those of an alias.
   */
  typeParamOwner(sym: Sym, file: FileId, decl: Decl): [boolean, u32] {
    const bound = this.bound(file);
    let own: SymbolId;
    switch (decl.kind) {
      case DeclKind.Class: {
        const c = decl.value;
        own = bound.classSymbol[c];
        break;
      }
      case DeclKind.Interface: {
        const i = decl.value;
        own = bound.interfaceSymbol[i];
        break;
      }
      case DeclKind.Alias:
        return [true, decl.value >>> 0];
      default:
        return [false, 0];
    }
    if (symbolIdIsNone(own) || own === sym.id) return [false, 0];
    return [false, (1 + own) >>> 0];
  }

  fileSymbol(file: FileId): Sym {
    return this.sym(file, this.bound(file).fileSymbol);
  }

  /**
   * The module that `spec` resolves to in `file`, for callers that know the specifier but not
   * its position: its resolution for a plain `import`, or else for whatever use requests it
   * there.
   */
  moduleOfSpecifier(file: FileId, spec: SemaAtom): Sym | null {
    const module = this.module(file);
    const modes = module.defaultMode;
    let found: ResolutionMode | null = null;
    for (const item of [modes, ResolutionMode.Import, ResolutionMode.Require, ResolutionMode.None] as const) {
      if (module.imports.containsKey([spec, item])) {
        found = item;
        break;
      }
    }
    const mode = found ?? module.defaultMode;
    return this.moduleOfSpecifierAs(file, spec, mode);
  }

  /**
   * `getModeForUsageLocation` of an import or export declaration or an import type, where
   * `specifiedMode` is the mode it specifies.
   */
  modeOfImport(file: FileId, specifiedMode: ResolutionMode): ResolutionMode {
    "use inline";
    if (specifiedMode === ResolutionMode.None) return this.module(file).defaultMode;
    return specifiedMode;
  }

  /** `getModeForUsageLocation` of the argument of `import()`. */
  modeOfImportCall(file: FileId): ResolutionMode {
    "use inline";
    return this.compilerOptionsForFile(file).importCallMode(this.module(file).defaultMode);
  }

  /** `getModeForUsageLocation` of the argument of `require()`, also in `import a = require()`. */
  modeOfRequire(file: FileId): ResolutionMode {
    const options = this.compilerOptionsForFile(file);
    if (options.importSyntaxAffectsModuleResolution()) return ResolutionMode.Require;
    return ResolutionMode.None;
  }

  /** `GetEmitSyntaxForUsageLocation` of the specifier of a plain `import`. */
  emitSyntaxOfImport(file: FileId): ResolutionMode {
    return this.compilerOptionsForFile(file).emitSyntaxForImport(this.module(file).impliedFormat);
  }

  /** `GetEmitSyntaxForUsageLocation` of the argument of `import()`. */
  emitSyntaxOfImportCall(file: FileId): ResolutionMode {
    return this.compilerOptionsForFile(file).emitSyntaxForImportCall(this.emitSyntaxOfImport(file));
  }

  /**
   * `getCompilerOptionsForFile`: the options of the referenced project that `file` belongs to,
   * or else those of the program.
   */
  compilerOptionsForFile(file: FileId): Pinned<Options> {
    return this.module(file).redirectForResolution ?? this.options;
  }

  /** `GetDefaultResolutionModeForFile` */
  defaultResolutionModeForFile(file: FileId): ResolutionMode {
    const options = this.compilerOptionsForFile(file);
    if (options.importSyntaxAffectsModuleResolution()) return this.module(file).impliedFormat;
    return ResolutionMode.None;
  }

  /**
   * `tryFindAmbientModule(moduleName, true /*withAugmentations* /)`: a relative name never
   * matches.
   */
  tryFindAmbientModule(spec: SemaAtom): Sym | null {
    const ambient = this.ambientModules.get_2(spec);
    if (ambient === null) return null;
    return !isRelative(this.atoms.bytes(spec)) ? this.canonical(ambient) : null;
  }

  /** True if some file may be `isBrought`. */
  bringsDeclarations(): boolean {
    "use inline";
    return this.options.typeRootOfLastResort !== null || this.namesTypesThatNothingLeadsTo();
  }

  namesTypesThatNothingLeadsTo(): boolean {
    return this.options.namesBunTypesByItself && !this.leadsToBunTypes;
  }

  typesNamedByBuild(file: FileId): TypesNamedByBuild | null {
    const package_ = this.module(file).packageJsonDirectory;
    if (atomIsNone(package_)) return null;
    if (endsWithText(this.atoms.bytes(package_), "/@types/bun") || endsWithText(this.atoms.bytes(package_), "/bun-types"))
      return TypesNamedByBuild.Bun;
    if (endsWithText(this.atoms.bytes(package_), "/@types/node") || endsWithText(this.atoms.bytes(package_), "/undici-types"))
      return TypesNamedByBuild.Node;
    return null;
  }

  /**
   * TypeScript reads installed declarations that `types` do not name where its own program leads to them: from the
   * roots of the project by an import in any form or by a `/// <reference types>`, in a package's declarations too. They
   * are the project's own then. A build loads more than that: the source that a package runs, an entry point that the
   * project leaves out. And it resolves otherwise: of a package that offers its source to a build, and of a referenced
   * project, it reads the source where TypeScript reads the declarations. So the walk passes through the project's own
   * sources and through declarations, and through nothing else: a hole here costs a report, never a build.
   */
  noteTypesThatProgramLeadsTo(isRootOfProject: (a: Bytes) => boolean): void {
    if (!this.options.namesBunTypesByItself) return;
    const pending = pinned(new Vec<u32>());
    const isReached = pinned(vecOf(filled(this.modules.length, false)));
    let leadsToBunTypes: boolean = false;
    const end = this.modules.length;
    outer: for (let index = 0; index < end; index++) {
      let item: boolean = isReached.room[index];
      if (!item) {
        const module = this.module(index);
        const isOfProject = !module.isFromExternalLibrary && module.redirectForResolution === null;
        const role = module.role;
        let holds: boolean;
        switch (role) {
          case FileRole.TypesOnly:
            holds = true;
            break;
          case FileRole.Checked:
            holds = isOfProject;
            break;
          default:
            holds = isOfProject && this.options.allowJs;
            break;
        }
        item = !holds;
      }
      if (item || !isRootOfProject(this.module(index).path.pretty)) continue;
      pending.push(index);
      while (pending.length > 0) {
        const file = pending.pop();
        if (this.typesNamedByBuild(file) === TypesNamedByBuild.Bun) {
          leadsToBunTypes = true;
          break outer;
        }
        const old = isReached.room[file];
        isReached.room[file] = true;
        if (!old) {
          for (const edge of this.module(file).edges) {
            const module = this.module(edge);
            const isOfProject = !module.isFromExternalLibrary && module.redirectForResolution === null;
            switch (module.role) {
              case FileRole.TypesOnly:
                break;
              case FileRole.Checked:
                if (!isOfProject) continue;
                break;
              default:
                if (!(isOfProject && this.options.allowJs)) continue;
                break;
            }
            pending.push(edge);
          }
        }
      }
    }
    this.leadsToBunTypes = leadsToBunTypes;
  }

  /** True if the code of a compile build refers to the file, directly or through others. */
  isReachedFromCode(file: FileId): boolean {
    const pending = pinned(vecCopied(this.codeGraph.compiledFiles));
    const isReached = pinned(vecOf(filled(this.modules.length, false)));
    while (pending.length > 0) {
      const reached = pending.pop();
      if (reached === file) return true;
      const old = isReached.room[reached];
      isReached.room[reached] = true;
      if (!old) pending.add(this.module(reached).edges);
    }
    return false;
  }

  /**
   * A file of the declarations that a build brings along where the project has not installed them
   * (`Options.typeRootOfLastResort`), or has neither named them (`Options.namesBunTypesByItself`) nor leads to
   * them.
   */
  isBrought(file: FileId): boolean {
    if (this.namesTypesThatNothingLeadsTo()) {
      const types2 = this.options.types;
      const types: Lasting<Pinned<Buf>[]> = types2 !== null ? types2.all() : [];
      const namesNode = types.some(x => isText(x.bytes(), "node"));
      const typesNamedByBuild = this.typesNamedByBuild(file);
      if (typesNamedByBuild !== null && typesNamedByBuild === TypesNamedByBuild.Bun) return true;
      if (typesNamedByBuild !== null && typesNamedByBuild === TypesNamedByBuild.Node && !namesNode) return true;
    }
    const root = this.options.typeRootOfLastResort;
    if (root === null) return false;
    const packages = stripSuffix(root.bytes(), "@types") ?? root.bytes();
    return startsWith(this.module(file).path.pretty, packages);
  }

  /** `Options.declarationsOfLastResort` */
  isOfLastResort(file: FileId): boolean {
    "use inline";
    const path = this.options.declarationsOfLastResort;
    return path.length !== 0 && isSame(this.module(file).path.text, path.bytes());
  }

  /** `resolveExternalModule`: the module that `spec` resolves to in `file` in `mode`. */
  moduleOfSpecifierAs(file: FileId, spec: SemaAtom, mode: ResolutionMode): Sym | null {
    // The specifier isn't a string literal (1141). No ambient pattern may match it.
    if (atomIsNone(spec)) return null;
    const importer = this.module(file);
    const resolved = importer.imports.get_2([spec, mode]);
    const ambient = this.tryFindAmbientModule(spec);
    if (ambient !== null && (resolved === null || !this.isOfLastResort(ambient.file))) return ambient;
    // A file that isn't a module still ends the search.
    if (resolved !== null) {
      // `LoadedCode.answerTypesFromNamedLoader` stands in where TypeScript has no answer, and a pattern is one.
      const imported = this.module(resolved);
      const isMadeByLoader = importer.role !== FileRole.Inferred && filesIsCompiled(this, resolved) && imported.facts.sourceLen === 0;
      if (isMadeByLoader) {
        const f = (): Sym | null => {
          if (this.ambientPatterns.length === 0) return null;
          const pattern = this.bestAmbientPattern(spec);
          if (pattern === null) return null;
          const augmented = this.patternAugmentations.get_2(spec);
          return this.canonical(augmented ?? pattern);
        };
        const pattern = f();
        if (pattern !== null) return pattern;
      }
      return imported.isModule() ? this.sym(resolved, this.bound(resolved).fileSymbol) : null;
    }
    const f = (): Sym | null => {
      if (this.ambientPatterns.length === 0) return null;
      const pattern = this.bestAmbientPattern(spec);
      if (pattern === null) return null;
      const augmented = this.patternAugmentations.get_2(spec);
      return this.canonical(augmented ?? pattern);
    };
    return f();
  }

  /**
   * `FindBestPatternMatch` over `c.patternAmbientModules`: the longest prefix wins, and on a tie the earliest
   * pattern.
   */
  bestAmbientPattern(spec: SemaAtom): Sym | null {
    const to = this.ambientPatterns.length;
    if (this.ambientPatternsByEnd.length === 0) return this.bestAmbientPatternAmong(spec, [0, to]);
    const endingWithTheStar = this.ambientPatternsByEnd[this.ambientPatternsByEnd.length - 1];
    const byEnd = subarray(this.ambientPatternsByEnd, 0, this.ambientPatternsByEnd.length - 1);
    const all = this.atoms.bytes(spec);
    const end = all.length > 0 ? all[all.length - 1] : null;
    const sameEnding: Lasting<u32[]> = end !== null ? byEnd[end] : [];
    const text = this.atoms.bytes(spec);
    let best: [usize, u32] | null = null;
    for (const at of sameEnding) {
      const [prefix, suffix] = this.ambientPatterns.room[at];
      if (
        (best === null || prefix.length > best[0] || (prefix.length === best[0] && at < best[1])) &&
        text.length >= prefix.length + suffix.length &&
        startsWith(text, prefix) &&
        endsWith(text, suffix)
      )
        best = [prefix.length, at];
    }
    for (const at of endingWithTheStar) {
      const [prefix, suffix] = this.ambientPatterns.room[at];
      if (
        (best === null || prefix.length > best[0] || (prefix.length === best[0] && at < best[1])) &&
        text.length >= prefix.length + suffix.length &&
        startsWith(text, prefix) &&
        endsWith(text, suffix)
      )
        best = [prefix.length, at];
    }
    return best !== null ? this.ambientPatterns.room[best[1]][2] : null;
  }

  /**
   * `bestAmbientPattern`, when only the patterns at `candidates` can match. These are indexes into
   * `ambientPatterns`, in any order.
   */
  bestAmbientPatternAmong(spec: SemaAtom, candidates: [u32, u32]): Sym | null {
    const text = this.atoms.bytes(spec);
    // (prefix length, index in `ambientPatterns`)
    let best: [usize, u32] | null = null;
    const [from, end] = candidates;
    for (let at = from; at < end; at++) {
      const [prefix, suffix] = this.ambientPatterns.room[at];
      if (
        (best === null || prefix.length > best[0] || (prefix.length === best[0] && at < best[1])) &&
        text.length >= prefix.length + suffix.length &&
        startsWith(text, prefix) &&
        endsWith(text, suffix)
      )
        best = [prefix.length, at];
    }
    return best !== null ? this.ambientPatterns.room[best[1]][2] : null;
  }

  /** `core.Some(symbol.Declarations, isSyntacticDefault)` */
  hasSyntacticDefault(symbol: Sym): boolean {
    const all = listDeref<[FileId, Decl]>(this.declsOf(symbol));
    let found: boolean = false;
    for (const [file, decl] of all) {
      const hir = this.hir(file);
      let holds: boolean;
      switch (decl.kind) {
        case DeclKind.ExportExpr: {
          const stmt = decl.value;
          if (hir.stmts[stmt].kind.kind === StmtKindTag.ExportDefault) holds = true;
          else holds = false;
          break;
        }
        case DeclKind.ExportSpec:
        case DeclKind.ExportStarAs:
          holds = true;
          break;
        case DeclKind.Fn: {
          const f = decl.value;
          holds = (hir.fns[f].flags & FLAGS_DEFAULT) !== 0;
          break;
        }
        case DeclKind.Class: {
          const c = decl.value;
          holds = (hir.classes[c].flags & FLAGS_DEFAULT) !== 0;
          break;
        }
        case DeclKind.Interface: {
          const i = decl.value;
          holds = (hir.interfaces[i].flags & FLAGS_DEFAULT) !== 0;
          break;
        }
        default:
          holds = false;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return found;
  }

  /**
   * `resolveExportByName`: `resolveExportByName(module, name)`. `null` if there is none, or
   * else `hasSyntacticDefault`. For a module that is `export =` it's a property of the type of
   * the value, which the symbol tables can't answer.
   */
  syntheticDefaultWith<U extends UsageMode & UsageImporter>(
    usage: U,
    module: Sym,
    resolveExportByName: (a: SemaAtom) => boolean | null,
  ): Sym | null {
    const options = filesUsageOptions<U>(this, usage);
    return this.syntheticDefaultInMode(usageMode(usage, this), options, module, resolveExportByName);
  }

  /** `syntheticDefaultWith`, given the mode of its `usage` and the options of the file that has it. */
  syntheticDefaultInMode(
    usage: ResolutionMode,
    options: Pinned<Options>,
    module: Sym,
    resolveExportByName: (a: SemaAtom) => boolean | null,
  ): Sym | null {
    const isFile = this.symbol(module).decls.some(x => x.kind === DeclKind.File);
    if (isFile && usage === ResolutionMode.Import) {
      const file = this.module(module.file);
      // For Node a CommonJS module is its own default, regardless of what it declares.
      switch (file.impliedFormat) {
        case ResolutionMode.Require:
          if (moduleKindIsNode(options.module)) return this.externalModuleSymbol(module);
          break;
        case ResolutionMode.Import:
          // Between ECMAScript modules there is no synthetic default.
          // `GetEmitModuleFormatOfFile`: a referenced project determines what its declaration
          // files are emitted as.
          return null;
        case ResolutionMode.None: {
          const holds =
            file.facts.kind === FileKind.Declaration &&
            file.redirectForResolution !== null &&
            file.redirectForResolution.module >= ModuleKind.Es2015 &&
            file.redirectForResolution.module <= ModuleKind.EsNext;
          if (holds) return null;
          break;
        }
      }
    }
    if (options.forbidsSyntheticDefaultImports) return null;
    let can: boolean;
    if (!isFile || this.hir(module.file).kind === FileKind.Declaration) {
      // A module that is only declared may have a synthetic default, unless it declares its
      // default or declares that it is an ECMAScript module.
      can = resolveExportByName(KNOWN_default) !== true;
      if (can) {
        const name = this.atoms.lookup(letters("__esModule"));
        can = name === null || resolveExportByName(name) === null;
      }
    } else if (this.hir(module.file).isJs) {
      // A JavaScript file has one if it has no ECMAScript module syntax and doesn't declare
      // that it is an ECMAScript module.
      const of = this.hir(module.file);
      can = !of.hasModuleSyntax || of.isForcedModule;
      if (can) {
        const name = this.atoms.lookup(letters("__esModule"));
        can = name === null || resolveExportByName(name) === null;
      }
    } else {
      // `hasExportAssignmentSymbol`: a TypeScript file declares its default explicitly,
      // unless it has `export =`.
      can = this.export(module, export_equals) !== null;
    }
    return can ? this.externalModuleSymbol(module) : null;
  }

  /** `isOnlyImportableAsDefault`: for Node's `import` a JSON module has only a default export. */
  isOnlyImportableAsDefault<U extends UsageMode & UsageImporter>(usage: U, module: Sym): boolean {
    if (!(moduleKindIsNode(filesUsageOptions<U>(this, usage).module) && usageMode(usage, this) === ResolutionMode.Import)) return false;
    const sourceFileOfModule = this.sourceFileOfModule(module);
    return sourceFileOfModule !== null && this.isJsonModule(sourceFileOfModule);
  }

  /** `GetSourceFileOfModule` */
  sourceFileOfModule(module: Sym): FileId | null {
    // `GetNonAugmentationDeclaration`
    const valueDeclaration = this.valueDeclaration(module);
    let declaration: [FileId, Decl] | null;
    if (valueDeclaration !== null) {
      declaration = valueDeclaration;
    } else {
      const all = listDeref<[FileId, Decl]>(this.declsOf(module));
      let found: [u32, Decl] | null = null;
      for (const item of all) {
        const [file, decl] = item;
        if (decl.kind === DeclKind.Module) {
          const m = decl.value;
          const list = this.hir(file).modules;
          if ((list !== null ? list.all() : [])[m].name.kind === ModuleNameKind.Global || this.isExternalModuleAugmentation(file, m)) {
            continue;
          }
        }
        found = item;
        break;
      }
      declaration = found;
    }
    return declaration !== null ? declaration[0] : null;
  }

  /** `IsExternalModuleAugmentation` */
  isExternalModuleAugmentation(file: FileId, m: ModuleId): boolean {
    const hir = this.hir(file);
    const bound = this.bound(file);
    const list = hir.modules;
    const moduleName = (list !== null ? list.all() : [])[m].name;
    if (moduleName.kind === ModuleNameKind.Ident) return false;
    const modules = hir.modules;
    const parent = bound.parentOfStmt((modules !== null ? modules.all() : [])[m].stmt);
    if (parent.kind === ParentKind.File) {
      const list = hir.modules;
      return fileInIsModuleFor(hir, (list !== null ? list.all() : [])[m].name);
    }
    if (parent.kind === ParentKind.Module) {
      const enclosingModule = parent.value;
      const list = hir.modules;
      const moduleName = (list !== null ? list.all() : [])[enclosingModule].name;
      const holds =
        moduleName.kind !== ModuleNameKind.Ident &&
        bound.parentOfStmt((hir.modules !== null ? hir.modules.all() : [])[enclosingModule].stmt).kind === ParentKind.File;
      return holds && !fileInIsModuleFor(hir, (hir.modules !== null ? hir.modules.all() : [])[enclosingModule].name);
    }
    return false;
  }

  /**
   * `ast.IsJsonSourceFile(file) || tspath.GetDeclarationFileExtension(file.FileName()) ==
   * ".d.json.ts"`
   */
  isJsonModule(file: FileId): boolean {
    const name = this.module(file).path.pretty;
    return this.hir(file).kind === FileKind.Json || isText(getDeclarationFileExtension(name), ".d.json.ts");
  }

  /**
   * `isESMFormatImportImportingCommonjsFormatFile` for a plain `import` in `from`: a file that
   * is emitted as CommonJS, imported by a file whose `import`s are emitted as `import`s.
   */
  isCommonjsToNode(from: FileId, module: Sym): boolean {
    const all = this.symbol(module).decls;
    return (
      all.some(x => x.kind === DeclKind.File) &&
      this.emitSyntaxOfImport(from) === ResolutionMode.Import &&
      this.module(module.file).impliedFormat === ResolutionMode.Require
    );
  }

  /**
   * True if the import is emitted as `require` (`getEmitSyntaxForModuleSpecifierExpression`, see
   * `syntheticDefault` for `usage`), and `module` is a file that's emitted as an ECMAScript
   * module (`GetImpliedNodeFormatForEmit`).
   */
  isCommonjsImportOfEsmFile<U extends UsageMode>(usage: U, module: Sym): boolean {
    const all = this.symbol(module).decls;
    return (
      all.some(x => x.kind === DeclKind.File) &&
      usageMode(usage, this) === ResolutionMode.Require &&
      this.module(module.file).impliedFormat === ResolutionMode.Import
    );
  }

  /**
   * `InternalSymbolNameModuleExports`. From Node 20 on, `require` of an ECMAScript module returns its export named
   * `"module.exports"`, if it has one. `null` unless `module` is `node20` .. `nodenext`.
   */
  moduleExportsName(): SemaAtom | null {
    "use inline";
    if (!(this.options.module >= ModuleKind.Node20 && this.options.module <= ModuleKind.NodeNext)) return null;
    return this.atoms.lookup(letters("module.exports"));
  }

  /**
   * The link step: resolves the aliases and the exports of every module. `Files` is immutable
   * afterwards.
   */
  link(host: DynHost): void {
    // A file that's unreachable from every starting point is in `modules` but not in `order`.
    const end = this.modules.length;
    const unordered = pinned(new Vec<u32>());
    for (let item = 0; item < end; item++) {
      if (this.ranks[item] !== 0xffffffff) continue;
      unordered.push(item);
    }
    const modulesResolvedAtMerge = this.modulesResolvedAtMerge;
    const nested2 = pinned(new Vec<Sym>());
    for (const item of modulesResolvedAtMerge) {
      const f = (module: Sym): [Sym, Pinned<ModuleSymbolLinks>] | null => {
        const links = this.memo.moduleLinks.get(module);
        if (links === null) return null;
        return [module, links];
      };
      const sym = f(item);
      if (sym === null) continue;
      if (!isNested(sym)) continue;
      nested2.push(sym[0]);
    }
    const found = GuardedBy2.new<[Pinned<Vec<Sym>>, Pinned<Vec<FailedLookup>>]>([nested2, new Vec<FailedLookup>()]);
    this.linkComponents(host, unordered.all(), found);
    const made = found.lock();
    let syms: [Pinned<Vec<Sym>>, Pinned<Vec<FailedLookup>>];
    try {
      const old = made.unsynchronizedValue;
      made.unsynchronizedValue = [new Vec<Sym>(), new Vec<FailedLookup>()];
      syms = old;
    } finally {
      made.drop();
    }
    const [nested, failedLookups] = syms;
    sharedSortByKey(failedLookups.all(), (it: FailedLookup): [FileId, ExprId] => [it.file, it.identifier], fileIdAndExprIdCmpOrd2);
    this.failedLookups = sliceIn(failedLookups.all());
    nested.retain(given => this.canonical(given).equals(given));
    sharedSortUnstable(nested.all(), symCmp);
    nested.dedup((x, y) => x.equals(y));
    // One of these can be the symbol made for an `import * as ns`, which belongs to the importing file. Checking
    // any file with two `export *` reads its declarations, so the importing file can't be a leaf.
    for (const module of nested.all()) {
      const at = module.file;
      const module2 = this.modules.room[at];
      module2.module.module.isLeaf = false;
      module2.module.module.isReadByEveryTask = false;
    }
    this.modulesWithNestedExportCollisions = sliceIn(nested.all());
    for (const part of this.rejectedMerges.all()) {
      const targetParts = part.targetParts;
      const sourceParts = part.sourceParts;
      for (const it of targetParts) {
        const file = it.file;
        hashSetInsert(this.filesWithRejectedMerges, file);
      }
      for (const it of sourceParts) {
        const file = it.file;
        hashSetInsert(this.filesWithRejectedMerges, file);
      }
    }
    this.isLinked = true;
    const aliases = pinned(this.findAliasesFromNestedExportCollisions());
    this.aliasesFromNestedExportCollisions = sliceIn(aliases.all());
  }

  findAliasesFromNestedExportCollisions(): Vec<[Sym, FileId]> {
    const nested = this.modulesWithNestedExportCollisions;
    const found = pinned(new Vec<[Sym, u32]>());
    if (nested.length === 0) return found.moved();
    for (const file of this.order) {
      const trees = this.trees(file);
      const { hir, bound } = trees;
      for (const part of bound.symbols.list.all()) {
        if ((part.flags & SYM_FLAGS_ALIAS) === 0) continue;
        const symbol = bound.symbols.decode(part);
        for (const decl of symbol.decls) {
          let specifier: [SemaAtom, ResolutionMode] | null;
          if (decl.kind === DeclKind.ImportNamespace) {
            const import_ = decl.value;
            const import2 = hir.imports[import_];
            specifier = [import2.spec, this.modeOfImport(file, import2.mode)];
          } else {
            // `{ default as d }` is another syntax for the default import, except in a binding pattern.
            const it = this.externalModuleMemberOf(file, decl);
            const atom = it !== null ? (it[2] !== KNOWN_default || (decl as Decl).kind === DeclKind.Require ? it : null) : null;
            if (atom !== null) specifier = [atom[0], atom[1]];
            else specifier = null;
          }
          const module = specifier !== null ? this.moduleOfSpecifierAs(file, specifier[0], specifier[1]) : null;
          if (module !== null && !(searchBy(nested, x => symCmp(x, module)) instanceof ThrownUsize)) found.push([module, file]);
        }
      }
    }
    sharedSortUnstable2<Sym, u32>(found.all(), symCmp, u32Cmp);
    found.dedup((x, y) => x[0].equals(y[0]) && x[1] === y[1]);
    return found.moved();
  }

  /**
   * Links each component as soon as the components it imports are published. Each component gets its own resolver
   * and publishes immediately. There's no barrier, so a long chain of imports only delays the components that depend
   * on it.
   *
   * The result depends only on the program, not on how the threads are scheduled:
   * - The levels determine which results of other tasks a task reads. See `LinkPlan`.
   * - A task starts with an empty buffer and processes its files in order.
   * - A task publishes its results for the symbols of its own files, and keeps the failed lookups in those files. It
   *   discards its results for aliases and modules of other files, because the tasks for those files compute them.
   * - Its results for other symbols of other files are deferred until all tasks have ended. Then the first entry for a
   *   key wins, with the components ordered by level.
   *
   * The order only saves work. An alias can depend on a file that its own file doesn't import: through an ambient
   * module, a UMD global, an `import a = b.c` in a script, or a module augmentation. A task resolves for itself
   * whatever it may not read.
   *
   * A thread that doesn't find a ready component exits if the remaining levels are too narrow for the threads still
   * present. Otherwise it sleeps until more components are ready than the thread that made them ready can link
   * itself. So a chain of modules is linked by one thread, which never waits.
   */
  linkComponents(
    host: DynHost,
    unordered: Lasting<FileId[]>,
    found: Pinned<GuardedBy2<[Pinned<Vec<Sym>>, Pinned<Vec<FailedLookup>>]>>,
  ): void {
    const all = this.components.all;
    const syms = this.resolvedAtMerge.all();
    // A large component is linked in shares, each a task of its own.
    const shares = pinned(new Vec<Share>());
    const split = pinned(HashMapHashMap.default2_2<u32, Pinned<SplitComponent>, typeof ManualsOfU32>(ManualsOfU32));
    const shareByFile = pinned(new Vec<u32>());
    for (let i = 0; i < all.length; i++) {
      const component = all[i];
      if (host.threads() <= 1) continue;
      if (component.files.length < MIN_FILES_TO_SPLIT) continue;
      const count = Math.min(Math.trunc(component.files.length / MIN_FILES_IN_SHARE), 2 * host.threads());
      const first = shares.length;
      shareByFile.resize(this.modules.length, WHOLE_COMPONENT);
      const size = divCeil(component.files.length, count);
      const count2 = Math.trunc((component.files.length + size - 1) / size);
      for (let i2 = 0; i2 < count2; i2++) {
        const from = i2 * size;
        const to = Math.min(i2 * size + size, component.files.length);
        const files = subarray(component.files, from, to);
        for (const file of files) shareByFile.room[file] = shares.length;
        shares.push(new Share(i >>> 0, files));
      }
      const to = shares.length;
      const unfinished = only<u32>(Math.max(to - first, 0) >>> 0);
      split.insertRecords<Pinned<SplitComponent>>(i >>> 0, new SplitComponent([first, to], unfinished[0]));
    }
    const shareHasCycles = mappedList<Share, boolean>(shares.all(), item => false);
    const list = mappedList<ComponentsComponent, u32>(all, item => item.level);
    const allMappedList = mappedList<ComponentsComponent, boolean>(all, item => false);
    const x = GuardedBy2.new<usize>(0);
    const hasPublished = Condition.new();
    const syms2 = this.circularAtMerge.all();
    const set = pinned(HashSet.default2<Sym, typeof OfSym>(OfSym));
    for (const sym of syms) set.insert(sym[0]);
    for (const item of syms2) set.insert(item[0]);
    const modulesResolvedAtMerge = this.modulesResolvedAtMerge;
    const set2 = pinned(HashSet.default2<Sym, typeof OfSym>(OfSym));
    for (const value of modulesResolvedAtMerge) set2.insert(value);
    const mappedList2 = mappedList<Share, boolean>(shares.all(), item => false);
    const plan = pinned(
      new LinkPlan(
        /* componentByFile */ this.components.ofFile,
        /* levels */ list.moved(),
        /* isPublished */ allMappedList.moved(),
        /* asleep */ x.moved(),
        hasPublished,
        /* aliasesAtMerge */ set.moved(),
        /* modulesAtMerge */ set2.moved(),
        shareByFile.moved(),
        /* isSharePublished */ mappedList2.moved(),
      ),
    );
    const ends = pinned(vecOf<usize>(filled<usize>(all.length + 1, 0)));
    // The importers of each component, in one flat list. `ends` delimits each component's
    // range.
    for (const part of all) {
      for (const imported of part.imports) ends.room[imported]++;
    }
    let total: usize = 0;
    const endsAll = ends.all();
    for (let i = 0; i < endsAll.length; i++) {
      total += endsAll[i];
      endsAll[i] = total;
    }
    const importers = pinned(vecOf<u32>(filled<u32>(total, 0)));
    for (let i = all.length - 1; i >= 0; i--) {
      const component = all[i];
      for (const imported of component.imports) {
        ends.room[imported]--;
        importers.room[ends.room[imported]] = i >>> 0;
      }
    }
    // Each range was filled back to front, so `ends[at]` is now where range `at` starts.
    const waitsFor = mappedList<ComponentsComponent, u32>(all, item => item.imports.length);
    const planAll = plan.levels.all();
    let best: usize | null = null;
    let top: usize | null = null;
    for (const item of planAll) {
      const item2 = item + 1;
      if (top === null || orderOf(item2, top) >= 0) {
        best = item2;
        top = item2;
      }
    }
    const widths = pinned(vecOf<usize>(filled<usize>(best ?? 0, 0)));
    for (const level of plan.levels.all()) widths.room[level]++;
    for (const share of shares.all()) widths.room[plan.levels.room[share.component]]++;
    const widestFrom = pinned(vecOf<usize>(filled<usize>(widths.length + 1, 0)));
    // `widest_from[level]` is the width of the widest level from `level` up. More threads than that can't all be
    // busy.
    const end = widths.length;
    for (let level = end - 1; level >= 0; level--) widestFrom.room[level] = Math.max(widestFrom.room[level + 1], widths.room[level]);
    const allEnd = all.length;
    const heap = pinned(new BinaryHeap<u64, typeof OfU64>(new Vec<u64>(), OfU64));
    for (let it = 0; it < allEnd; it++) {
      if (all[it].imports.length !== 0) continue;
      const it2: u64 = wrapU64(u64(plan.levels.room[it]) << 32n) | u64(it);
      heap.push(it2);
    }
    const shared = GuardedBy.new<Pinned<Queue>, never>(
      new Queue(/* ready */ heap.moved(), /* finished */ 0, /* notTaken */ widths.moved(), /* lowest */ 0, /* present */ 0, /* asleep */ 0),
    );
    // Wakes threads that sleep because `ready` is empty, when it's refilled or all components are finished.
    const hasTasks = Condition.new();
    // `Files.declsOf` reads these without asking the plan, so they're only published after all tasks have ended.
    const decls = GuardedBy.new<Pinned<Vec<Pinned<Vec<[Sym, Lasting<[FileId, Decl][]>]>>>>, never>(
      new Vec<Pinned<Vec<[Sym, Lasting<[u32, Decl][]>]>>>(),
    );
    // (`priority` of the component, the share, its deferred results)
    const leftOver = GuardedBy.new<Pinned<Vec<[u64, u32, Pinned<Resolved>]>>, never>(new Vec<[u64, u32, Pinned<Resolved>]>());
    const linkFiles = (
      resolved: Pinned<Resolved>,
      at: u32,
      files: Lasting<FileId[]>,
      share: u32,
      isInShare: (a: FileId) => boolean,
    ): void => {
      // Links `files`, which are in component `at`, and publishes the results for the files that `isInShare` accepts.
      this.resolveFiles(files, [plan, at], share, resolved);
      if (share !== WHOLE_COMPONENT && resolved.hasCycles) {
        shareHasCycles.room[share] = true;
        return;
      }
      const symbolDecls = pinned(resolved.decls.taken());
      symbolDecls.retain(it => isInShare(it[0].file));
      if (symbolDecls.length !== 0) {
        using made = decls.lock();
        made.unsynchronizedValue.push(symbolDecls);
      }
      const nested = pinned(new Vec<Sym>());
      const failedLookups = pinned(resolved.failedLookups.taken());
      failedLookups.retain(it => plan.componentOf(it.file) === at && isInShare(it.file));
      const rest = this.publishOwn(resolved, plan, at, isInShare, nested);
      if (nested.length !== 0 || failedLookups.length !== 0) {
        using found2 = found.lock();
        found2.unsynchronizedValue[0].add(nested.all());
        nested.length = 0;
        found2.unsynchronizedValue[1].add(failedLookups.all());
        failedLookups.length = 0;
      }
      if (rest !== null) {
        using made = leftOver.lock();
        made.unsynchronizedValue.push([wrapU64(u64(plan.levels.room[at]) << 32n) | u64(at), share, rest]);
        return;
      }
    };
    const workers = Math.min(host.threads(), widestFrom.room[0]);
    host.parallel(workers, given => {
      const resolved = pinned(Resolved.default());
      let queue = shared.lock();
      let queueLives = true;
      try {
        queue.unsynchronizedValue.present++;
        let hasPaused: boolean = false;
        const batch = pinned(new Vec<u64>());
        for (;;) {
          // Take the lowest component first. A thread that finishes a component pushes the components this made
          // ready and pops the lowest without releasing the lock. So some thread is always working on the lowest
          // unfinished component.
          const queueNext = queue.unsynchronizedValue.ready.pop_2();
          if (queueNext === null) {
            if (queue.unsynchronizedValue.finished === all.length) break;
            // The remaining levels can't keep all present threads busy, so this one exits. The rest never need
            // to wake it.
            const isAnyLeft = queue.unsynchronizedValue.lowest < queue.unsynchronizedValue.notTaken.length;
            if (isAnyLeft && queue.unsynchronizedValue.present > widestFrom.room[queue.unsynchronizedValue.lowest]) {
              queue.unsynchronizedValue.present--;
              return;
            }
            const old = hasPaused;
            hasPaused = true;
            if (!old) {
              queueLives = false;
              queue.drop();
              pauseBeforeSleeping();
              const next = shared.lock();
              if (queueLives) queue.drop();
              queue = next;
              queueLives = true;
              continue;
            }
            queue.unsynchronizedValue.asleep++;
            hasTasks.waitGuarded(queue);
            queue.unsynchronizedValue.asleep--;
            continue;
          }
          hasPaused = false;
          // A package of ten thousand one-line modules is ten thousand components that are ready at the same
          // time. A thread takes its share of half of them, so that the threads don't queue up for the lock. The
          // share counts the threads that have yet to start, because the files without imports are all ready when
          // the first thread gets here. The components it takes are all on one level. A component only waits for
          // lower levels (`LinkPlan.mayRead`), so none of them waits for what another one of them makes ready,
          // which this thread only queues when it's through with all of them.
          batch.length = 0;
          batch.push(queueNext);
          const more = Math.trunc(queue.unsynchronizedValue.ready.all.length / (2 * workers));
          for (let i = 0; i < more; i++) {
            done: {
              if (queue.unsynchronizedValue.ready.all.length > 0) {
                const it = queue.unsynchronizedValue.ready.all.room[0];
                if (it >> 32n === queueNext >> 32n) {
                  batch.push(it);
                  break done;
                }
              }
              break;
            }
            queue.unsynchronizedValue.ready.pop_2();
          }
          for (const next of batch.all()) queue.unsynchronizedValue.notTaken.room[int(next >> 32n)]--;
          for (;;) {
            const at = queue.unsynchronizedValue.lowest;
            if (!(at < queue.unsynchronizedValue.notTaken.length && queue.unsynchronizedValue.notTaken.room[at] === 0)) break;
            queue.unsynchronizedValue.lowest++;
          }
          queueLives = false;
          queue.drop();
          const nowReady = pinned(new Vec<u64>(64));
          let finished: usize = 0;
          for (const next of batch.all()) {
            let at: u32 = int(next & 0xffffffffn);
            const finish = split.lookUp(at);
            if (finish !== undefined) {
              const split2 = finish;
              const from = split2.shares[0];
              const end = split2.shares[1];
              for (let i = from; i < end; i++) {
                // Sort key: level, then program order. The shares come after the components.
                const level = plan.levels.room[shares.room[i].component];
                nowReady.push(wrapU64(u64(level) << 32n) | (u64(all.length) + u64(i)));
              }
              continue;
            }
            if (at >= all.length) {
              const share = at - all.length;
              const sharesShare = shares.room[share];
              const component = sharesShare.component;
              const files = sharesShare.files;
              linkFiles(resolved, component, files, share, file => plan.shareOf(file) === share);
              Relaxed.store(plan.isSharePublished.room, share, true);
              const split2 = split.rows.values.room[split.find(component)!];
              if (Ordered.sub(split2.unfinishedAt, 0, 1) !== 1) continue;
              at = component;
              const from = split2.shares[0];
              const end = split2.shares[1];
              if (anyFrom(from, end, i => shareHasCycles.room[i])) {
                const files = all[at].files;
                linkFiles(resolved, at, files, WHOLE_COMPONENT, file => {
                  const planAt = plan.shareOf(file);
                  return shareHasCycles.room[planAt];
                });
              }
            } else {
              linkFiles(resolved, at, all[at].files, WHOLE_COMPONENT, given => true);
            }
            finished++;
            plan.setPublished(at);
            const at2 = at;
            const from = ends.room[at2];
            const to = ends.room[at2 + 1];
            for (let i = from; i < to; i++) {
              const at = importers.room[i];
              if (Ordered.sub(waitsFor.room, at, 1) !== 1) continue;
              nowReady.push(wrapU64(u64(plan.levels.room[at]) << 32n) | u64(at));
            }
          }
          const next = shared.lock();
          if (queueLives) queue.drop();
          queue = next;
          queueLives = true;
          queue.unsynchronizedValue.ready.extend<Pinned<Vec<u64>>>(nowReady);
          queue.unsynchronizedValue.finished += finished;
          if (queue.unsynchronizedValue.finished === all.length) hasTasks.notifyAll();
          // This thread pops one of them itself.
          const end = Math.min(Math.max(queue.unsynchronizedValue.ready.all.length - 1, 0), queue.unsynchronizedValue.asleep);
          for (let i = 0; i < end; i++) hasTasks.notifyOne();
        }
        queueLives = false;
        queue.drop();
        for (;;) {
          const made = decls.lock();
          let syms: Pinned<Vec<[Sym, Lasting<[FileId, Decl][]>]>> | null;
          try {
            syms = made.unsynchronizedValue.length > 0 ? made.unsynchronizedValue.pop() : null;
          } finally {
            made.drop();
          }
          if (syms === null) return;
          for (const [sym, decls] of syms.all()) this.memo.decls.insert(sym, decls);
        }
      } finally {
        if (queueLives) queue.drop();
      }
    });
    const made = leftOver.lock();
    let resolveds: Pinned<Vec<[u64, u32, Pinned<Resolved>]>>;
    try {
      resolveds = pinned(made.unsynchronizedValue.taken());
    } finally {
      made.drop();
    }
    const leftOver2 = resolveds;
    sharedSortUnstableByKey<[u64, u32, Pinned<Resolved>], [u64, u32]>(leftOver2.all(), it => [it[0], it[1]], u64AndU32CmpOrd2);
    const found2 = found.lock();
    let found3Lives = true;
    try {
      const resolveds = leftOver2.all();
      for (const [, , resolved] of resolveds) {
        const { keys, values } = resolved.moduleLinks.rows;
        for (let i = 0; i < keys.length; i++) {
          if (isNested([keys.room[i], values.room[i]])) found2.unsynchronizedValue[0].push(keys.room[i]);
        }
        found2.unsynchronizedValue[1].add(resolved.failedLookups.all());
        resolved.failedLookups.length = 0;
        this.publish(resolved);
      }
      const resolved = pinned(Resolved.default());
      this.resolveFiles(unordered, null, WHOLE_COMPONENT, resolved);
      const { keys, values } = resolved.moduleLinks.rows;
      for (let i = 0; i < keys.length; i++) {
        if (isNested([keys.room[i], values.room[i]])) found2.unsynchronizedValue[0].push(keys.room[i]);
      }
      found2.unsynchronizedValue[1].add(resolved.failedLookups.all());
      resolved.failedLookups.length = 0;
      this.publish(resolved);
      return;
    } finally {
      if (found3Lives) found2.drop();
    }
  }

  /**
   * Runs one task of the link step. First it computes the links of every alias of `files`, file
   * by file in symbol order, because the order determines where a cycle is entered. Then, with
   * nothing in progress, it computes everything else.
   */
  resolveFiles(files: Lasting<FileId[]>, scope: [Pinned<LinkPlan>, u32] | null, share: u32, resolved: Pinned<Resolved>): void {
    resolved.clear();
    const resolver = pinned(AliasResolver.new(this, resolved));
    resolver.scope = scope;
    resolver.share = share;
    let aliases: usize = 0;
    for (const part of files) aliases += this.bound(part).symbols.countWith(SYM_FLAGS_ALIAS);
    resolved.aliasLinks.reserve(aliases);
    resolved.symbolFlags.reserve(aliases);
    // Most symbols don't need linking. These are the ones that do.
    const linked = resolved.linked;
    // Nothing is checked at these, so a cycle isn't entered there.
    const unchecked = pinned(new Vec<Sym>());
    for (const part of files) {
      const self = this.bound(part).symbols;
      const end = self.list.length;
      for (let i = 0; i < end; i++) {
        const symbol = self.at(i);
        const sym = new Sym(part, i);
        const kinds = SYM_FLAGS_ALIAS | SYM_FLAGS_MODULE | SYM_FLAGS_MERGED;
        if ((symbol.flags & kinds) !== 0 || symbol.decls.length > 1) linked.push(sym);
        if ((symbol.flags & SYM_FLAGS_ALIAS) === 0) continue;
        if (this.skipsTypeChecking(sym.file)) {
          unchecked.push(sym);
          continue;
        }
        // This is where the walk reaches an `ExportAssignment`, which declares one of these names.
        if (symbol.name === KNOWN_default || symbol.name === export_equals) {
          let isChecked: boolean = symbol.name === KNOWN_default;
          for (const decl of symbol.decls) {
            const x = decl.kind !== DeclKind.ExportExpr || !checkExportAssignment(resolver, sym.file, decl.value);
            isChecked ||= x;
          }
          if (!isChecked) {
            unchecked.push(sym);
            continue;
          }
        }
        resolver.aliasLinks(sym);
      }
    }
    for (const sym of unchecked.all()) {
      resolver.aliasLinks(sym);
    }
    const decls = pinned(new Vec<[Sym, Lasting<[u32, Decl][]>]>());
    const declBuffer = pinned(new Vec<[u32, Decl]>());
    for (const sym of linked.all()) {
      const symbol = this.symbol(sym);
      if ((symbol.flags & SYM_FLAGS_ALIAS) !== 0) resolver.symbolFlags(sym);
      if ((symbol.flags & SYM_FLAGS_MODULE) !== 0) resolver.linkModule(sym);
      const hasSeveral = (symbol.flags & SYM_FLAGS_MERGED) !== 0 || symbol.decls.length > 1;
      if (hasSeveral && this.canonical(sym).equals(sym)) {
        declBuffer.length = 0;
        this.collectDecls(sym, declBuffer);
        decls.push([sym, sliceIn(declBuffer.all())]);
      }
    }
    resolved.decls.become(decls);
    resolved.hasCycles = resolver.cycles > 0;
    // Other threads wait for the one that publishes, and the tables are indexed by symbol. So the entries for the
    // symbols of `files` come first, in symbol order. A task has one entry per key, so the order doesn't matter
    // otherwise.
    const { aliasLinks, symbolFlags } = resolved;
    resolved.aliasLinksInOrder.reserve(aliasLinks.rows.keys.length);
    resolved.symbolFlagsInOrder.reserve(symbolFlags.rows.keys.length);
    for (const sym of linked.all()) {
      const entry = aliasLinks.removeEntry(sym);
      if (entry !== null) resolved.aliasLinksInOrder.push(entry);
      const symbolFlagsEntry = symbolFlags.removeEntry(sym);
      if (symbolFlagsEntry !== null) resolved.symbolFlagsInOrder.push(symbolFlagsEntry);
    }
    for (let i = 0; i < aliasLinks.rows.keys.length; i++) {
      resolved.aliasLinksInOrder.push([aliasLinks.rows.keys.room[i], aliasLinks.rows.values.room[i]]);
    }
    for (let i = 0; i < symbolFlags.rows.keys.length; i++) {
      resolved.symbolFlagsInOrder.push([symbolFlags.rows.keys.room[i], symbolFlags.rows.values.room[i]]);
    }
    aliasLinks.clear();
    symbolFlags.clear();
  }

  /**
   * Publishes the results of the task for component `own` for the symbols of its files. Adds the modules among them
   * that are `isNested` to `nested`. Returns its results for symbols of other files that are neither aliases nor
   * modules, if there are any.
   */
  publishOwn(
    resolved: Pinned<Resolved>,
    plan: Pinned<LinkPlan>,
    own: u32,
    isInShare: (a: FileId) => boolean,
    nested: Pinned<Vec<Sym>>,
  ): Pinned<Resolved> | null {
    const rest = pinned(Resolved.default());
    const all = resolved.aliasLinksInOrder.all();
    for (const [sym, links] of all) {
      if (plan.componentOf(sym.file) === own && isInShare(sym.file)) this.aliasSymbolLinks.insert(sym, links);
      else if ((this.flags(sym) & SYM_FLAGS_ALIAS) === 0) rest.aliasLinksInOrder.push([sym, links]);
    }
    // Every key here is an alias, so none of them belongs in `rest`.
    const syms = resolved.symbolFlagsInOrder.all();
    for (const [sym, flags] of syms) {
      if (plan.componentOf(sym.file) === own && isInShare(sym.file)) {
        const known = (flags | FLAGS_KNOWN) >>> 0;
        this.memo.symbolFlags.insert(sym, known);
      }
    }
    const { keys, values } = resolved.moduleLinks.rows;
    for (let i = 0; i < keys.length; i++) {
      const module = keys.room[i];
      const links = values.room[i];
      if (plan.componentOf(module.file) === own && isInShare(module.file)) {
        if (isNested([module, links])) nested.push(module);
        this.memo.moduleLinks.insert(module, links);
      } else if ((this.flags(module) & SYM_FLAGS_MODULE) === 0) {
        rest.moduleLinks.insert(module, links);
      }
    }
    const isEmpty = rest.aliasLinksInOrder.length === 0 && rest.moduleLinks.rows.keys.length === 0;
    return !isEmpty ? rest : null;
  }

  /** Publishes everything in `resolved`. Only called at a barrier, on one thread. */
  publish(resolved: Pinned<Resolved>): void {
    const all = resolved.aliasLinksInOrder.all();
    for (const [sym, links] of all) this.aliasSymbolLinks.insert(sym, links);
    const syms = resolved.symbolFlagsInOrder.all();
    for (const [sym, flags] of syms) {
      const known = (flags | FLAGS_KNOWN) >>> 0;
      this.memo.symbolFlags.insert(sym, known);
    }
    const { keys, values } = resolved.moduleLinks.rows;
    for (let i = 0; i < keys.length; i++) {
      const module = keys.room[i];
      const links = values.room[i];
      this.memo.moduleLinks.insert(module, links);
    }
    for (const [sym, decls] of resolved.decls.all()) this.memo.decls.insert(sym, decls);
  }

  /** The `FailedLookup`s for the identifier `e` of `file`. */
  failedLookupsOf(file: FileId, e: ExprId): Lasting<FailedLookup[]> {
    const all = this.failedLookups;
    const from = partitionPoint(all, 0, all.length, it => (fileIdCmp(it.file, file) || exprIdCmp(it.identifier, e)) < 0);
    const count = partitionPoint(all, from, all.length, it => it.file === file && it.identifier === e);
    return subarray(all, from, from + count);
  }

  /** `means(sym, meaning)`, if no alias has to be resolved for it. */
  hasMeaningByOwnFlags(sym: Sym, meaning: SymFlags): boolean | null {
    if (meaning === 0) return false;
    const flags = this.flags(sym);
    if ((flags & meaning) !== 0) return true;
    return (flags & SYM_FLAGS_ALIAS) === 0 ? false : null;
  }

  /** See `Resolve.means`. */
  means(sym: Sym, meaning: SymFlags): boolean {
    const known = this.hasMeaningByOwnFlags(sym, meaning);
    if (known !== null) return known;
    if (this.isLinked) return aliasMeans_ProgramLinked(this, sym, meaning);
    return resolveBeforeLink<boolean>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return aliasMeans(resolver, sym, meaning);
    });
  }

  /** `symbolFlags(sym)`, if no alias has to be resolved for it. */
  storedSymbolFlags(sym: Sym): SymFlags | null {
    const flags = this.flags(sym);
    if ((flags & SYM_FLAGS_ALIAS) === 0) return flags;
    const stored = this.memo.symbolFlags.raw(sym);
    return stored !== 0 ? stored & ~FLAGS_KNOWN : null;
  }

  /** See `Resolve.symbolFlags`. */
  symbolFlags(sym: Sym): SymFlags {
    const stored = this.storedSymbolFlags(sym);
    if (stored !== null) return stored;
    if (this.isLinked) return this.symbolFlagsOfAlias(sym);
    return resolveBeforeLink<SymFlags>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return resolver.symbolFlagsOfAlias(sym);
    });
  }

  /** `resolveAlias(sym)`, if no alias has to be resolved for it. */
  storedAliasTarget(sym: Sym): Sym | null | undefined {
    if ((this.flags(sym) & SYM_FLAGS_ALIAS) === 0) return sym;
    const stored = this.aliasSymbolLinks.get(sym);
    if (stored === null) return undefined;
    return stored.aliasTarget;
  }

  /** See `Resolve.resolveAlias`. */
  resolveAlias(sym: Sym): Sym | null {
    const stored = this.storedAliasTarget(sym);
    if (stored !== undefined) return stored;
    if (this.isLinked) return this.aliasLinksSym(sym).aliasTarget;
    return resolveBeforeLink<Sym | null>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return resolver.aliasLinks(sym).aliasTarget;
    });
  }

  /** `canHaveSyntheticDefault`: see `Resolve.syntheticDefault`. */
  syntheticDefault<U extends UsageMode & UsageImporter>(usage: U, module: Sym): Sym | null {
    if (this.isLinked) return syntheticDefault2<U>(this, usage, module);
    return resolveBeforeLink<Sym | null>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return syntheticDefault<U>(resolver, usage, module);
    });
  }

  /** `resolveEntityName`, `dontResolveAlias`. `reportsErrors`: `!ignoreErrors`. */
  resolveEntityWith(
    file: FileId,
    scope: ScopeId,
    names: Lasting<SemaAtom[]>,
    meaning: SymFlags,
    reportsErrors: boolean,
    symbols: EntityNameLookup,
  ): Sym | null {
    if (this.isLinked) return resolveEntityWith_ProgramLinked(this, file, scope, names, meaning, reportsErrors, symbols);
    return resolveBeforeLink<Sym | null>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return resolveEntityWith(resolver, file, scope, names, meaning, reportsErrors, symbols);
    });
  }

  resolveAliasAs(sym: Sym, meaning: SymFlags): Sym | null {
    const flags = this.flags(sym);
    if ((flags & meaning) !== 0 || (flags & SYM_FLAGS_ALIAS) === 0) return sym;
    if (this.isLinked) return this.resolveResolveAliasAs(sym, meaning);
    return resolveBeforeLink<Sym | null>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return resolveAliasAs(resolver, sym, meaning);
    });
  }

  /**
   * The loop at the end of `resolveEntityName`: the first symbol on the alias chain from `sym`
   * that has `meaning` itself; the end of the chain if none has.
   */
  resolveAliasAsWith(sym: Sym, meaning: SymFlags, symbols: EntityNameLookup): Sym | null {
    for (let i = 0; i < 32; i++) {
      const flags = this.flags(sym);
      if ((flags & meaning) !== 0 || (flags & SYM_FLAGS_ALIAS) === 0) return sym;
      const next = symbols.resolveAlias(sym);
      if (next === null) return null;
      if (next.equals(sym)) return null;
      sym = next;
    }
    return null;
  }

  /** `moduleSymbolLinks.Get(module)`, filled in by `getExportsOfModule`. */
  moduleLinks(module: Sym): Pinned<ModuleSymbolLinks> {
    const refModuleSymbolLinks = this.memo.moduleLinks.get(module);
    let links: Pinned<ModuleSymbolLinks> | null;
    if (refModuleSymbolLinks !== null) {
      links = refModuleSymbolLinks;
    } else {
      const f = (): Pinned<ModuleSymbolLinks> | null => {
        const cloned = this.moduleOfClone(module);
        if (cloned === null) return null;
        return this.memo.moduleLinks.get(cloned);
      };
      links = f();
    }
    // `link` stores them for every symbol that has a flag of `SymFlags.MODULE`, or for the module that it clones.
    return links ?? this.noModuleLinks;
  }

  /** `getExportsOfModule` */
  exportsOfModule(module: Sym): Lasting<[SemaAtom, Sym][]> {
    return this.moduleLinks(module).resolvedExports.entries.all();
  }

  /**
   * The entries of `getExportsOfModule(module)` that aren't their own merged symbol.
   * `exportsOfModule` has the merged symbol instead.
   */
  unmergedExportsOfModule(module: Sym): Lasting<[SemaAtom, Sym][]> {
    return this.moduleLinks(module).unmergedExports;
  }

  /** `symbol.Exports[InternalSymbolNameExportStar].Declarations` */
  exportStarsOf(symbol: Sym): Vec<[FileId, StmtId]> {
    const stars = pinned(new Vec<[u32, u32]>(64));
    for (const part of listDeref<Sym>(this.parts(symbol))) {
      const list = this.bound(part.file).exportStars;
      const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
      for (const star of all) if (star[0] === part.id) stars.push([part.file, star[1]]);
    }
    return stars.moved();
  }

  hasExportStars(symbol: Sym): boolean {
    return listDeref<Sym>(this.parts(symbol)).some(x => {
      const list = this.bound(x.file).exportStars;
      const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
      return all.some(x2 => x2[0] === x.id);
    });
  }

  isTypeOnlyStarExport(module: Sym, name: SemaAtom): boolean {
    return this.typeOnlyExportStar(module, name) !== null;
  }

  /**
   * The end of the alias chain from `sym`: a symbol that isn't an alias at all, merged. tsgo has no such function,
   * because its callers want a specific meaning, which `resolveAliasAs` handles.
   */
  resolveAliasIfNeeded(sym: Sym): Sym | null {
    "use inline";
    const target = this.resolveAliasAs(sym, 0);
    if (target === null) return null;
    // `mergeSymbol` needs `resolveSymbol(target)`.
    return this.isMerged ? this.canonical(target) : target;
  }

  /** `getTypeOnlyAliasDeclarationEx(symbol, SymbolFlagsValue)` */
  typeOnlyAliasDeclarationEx(symbol: Sym): TypeOnlyDeclaration | null {
    for (let i = 0; i < 32; i++) {
      const flags = this.flags(symbol);
      if ((flags & SYM_FLAGS_ALIAS) === 0 || (flags & SYM_FLAGS_VALUE) !== 0) return null;
      const links = this.aliasLinks(symbol);
      if (links.typeOnlyDeclaration !== null) return links.typeOnlyDeclaration;
      const aliasTarget = links.aliasTarget;
      if (aliasTarget === null) return null;
      symbol = aliasTarget;
    }
    return null;
  }

  /** The record of `symbol`, if it was synthesized for an alias. */
  transientSymbol(symbol: Sym): TransientSymbol | null {
    if ((this.flags(symbol) & SYM_FLAGS_TRANSIENT) === 0) return null;
    return (
      this.trees(symbol.file)
        .transientSymbols.all()
        .find(item => item.symbol === symbol.id) ?? null
    );
  }

  transientSymbolOfAlias(alias: Sym, isCombined: boolean): Sym | null {
    const created =
      this.trees(alias.file)
        .transientSymbols.all()
        .find(item => item.alias === alias.id && item.isCombined === isCombined) ?? null;
    if (created === null) return null;
    return new Sym(alias.file, created.symbol);
  }

  /**
   * The result of `resolveESModuleSymbol` for the alias of an `import * as ns`, if it isn't the
   * module symbol itself.
   */
  moduleClone(originatingImport: Sym): Sym | null {
    return this.transientSymbolOfAlias(originatingImport, false);
  }

  /**
   * The result of `combineValueAndTypeSymbols` for `alias`, if the `export =` value has a
   * property of that name.
   */
  combinedSymbol(alias: Sym): Sym | null {
    return this.transientSymbolOfAlias(alias, true);
  }

  /**
   * True if `alias`, or an alias on the chain to its target, has a `combinedSymbol`. In that
   * case only types tell what `resolveAlias` and `getSymbolFlags` return for it.
   */
  hasSymbolToCombine(alias: Sym): boolean {
    let linksFollowed: i32 = 0;
    while (this.hasSymbolsToCombine && linksFollowed < 32 && (this.flags(alias) & SYM_FLAGS_ALIAS) !== 0) {
      if (this.combinedSymbol(alias) !== null) return true;
      let next: Sym | null;
      if (this.isLinked) {
        const links = this.aliasSymbolLinks.get(alias);
        next = links !== null ? links.immediateTarget : null;
      } else {
        next = this.aliasTarget(alias);
      }
      if (next === null) return false;
      alias = next;
      linksFollowed = (linksFollowed + 1) | 0;
    }
    return false;
  }

  /** `exportTypeLinks.target` of a symbol that `cloneTypeAsModuleType` created. */
  targetOfModuleClone(symbol: Sym): Sym | null {
    "use inline";
    const created = this.transientSymbol(symbol);
    if (created === null) return null;
    return !created.isCombined ? created.target : null;
  }

  /**
   * The alias that `symbol` was synthesized for, and whether `combineValueAndTypeSymbols`
   * created it. Otherwise it is `exportTypeLinks.originatingImport`.
   */
  aliasOfTransientSymbol(symbol: Sym): [Sym, boolean] | null {
    "use inline";
    const created = this.transientSymbol(symbol);
    if (created === null) return null;
    const alias = new Sym(symbol.file, created.alias);
    return [alias, created.isCombined];
  }

  /**
   * The module that `clone` was created from, unless something was merged into the clone. `getExportsOfModule` does
   * the same for both. Every `import * as ns` has a clone: a table for each would take imports x exports.
   */
  moduleOfClone(clone: Sym): Sym | null {
    if ((this.flags(clone) & SYM_FLAGS_TRANSIENT) === 0 || this.mergedExports.containsKey(clone) || this.mergedParts.containsKey(clone))
      return null;
    return this.targetOfModuleClone(clone);
  }

  /**
   * The symbol whose table is used as `Exports` of `sym`. `maps.Clone(symbol.Exports)`: a clone
   * that nothing was merged into has the same entries as its original.
   */
  holderOfExports(sym: Sym): Sym {
    if ((this.flags(sym) & SYM_FLAGS_TRANSIENT) !== 0 && !this.mergedExports.containsKey(sym)) {
      const target = this.targetOfModuleClone(sym);
      if (target !== null) return target;
    }
    return sym;
  }

  /**
   * `IsNonLocalAlias(sym, Value | Type | Namespace)`: an alias and nothing else, or an alias
   * merged with an assignment declaration.
   */
  isNonLocalAlias(sym: Sym): boolean {
    const flags = this.flags(sym);
    return (
      (flags & SYM_FLAGS_ALIAS) !== 0 &&
      ((flags & (SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE)) === 0 || (flags & SYM_FLAGS_ASSIGNMENT) !== 0)
    );
  }

  /** `IsTypeOnlyImportOrExportDeclaration` */
  isTypeOnlyImportOrExportDeclaration(file: FileId, decl: Decl): boolean {
    const hir = this.hir(file);
    // What a rewrite has loaded and kept for its types was written as an import of values: `Import.loadedAs`.
    switch (decl.kind) {
      case DeclKind.ImportDefault: {
        const import_ = decl.value;
        return hir.imports[import_].typeOnly && atomIsNone(hir.imports[import_].loadedAs);
      }
      case DeclKind.ImportNamespace: {
        const import_ = decl.value;
        return hir.imports[import_].typeOnly && atomIsNone(hir.imports[import_].loadedAs);
      }
      case DeclKind.ImportSpec: {
        const s = decl.value;
        if (hir.importSpecs[s].typeOnly) return true;
        const import_ = hir.importSpecs[s].import_;
        return hir.imports[import_].typeOnly && atomIsNone(hir.imports[import_].loadedAs);
      }
      case DeclKind.ImportEquals: {
        const import_ = decl.value;
        const list = hir.importEquals;
        return ((list !== null ? list.all() : [])[import_].flags & FLAGS_TYPE_ONLY) >>> 0 === FLAGS_TYPE_ONLY;
      }
      case DeclKind.ExportSpec: {
        const s = decl.value;
        return hir.exportSpecs[s].typeOnly || hir.exports[hir.exportSpecs[s].export_].typeOnly;
      }
      case DeclKind.ExportStarAs: {
        const statement = decl.value;
        const kind = hir.stmts[statement].kind;
        if (kind.kind === StmtKindTag.ExportStar && kind.typeOnly) return true;
        return false;
      }
      default:
        return false;
    }
  }

  /** `markSymbolOfAliasDeclarationIfTypeOnly` for the declaration `decl` in `file` of `sym`. */
  markSymbolOfAliasDeclarationIfTypeOnly(
    given: [Sym, FileId, Decl],
    exportStarDeclaration: [FileId, StmtId] | null,
    typeOnly: Ref<TypeOnlyDeclaration | null>,
  ): void {
    const [sym, file, decl] = given;
    if (typeOnly.value !== null) return;
    typeOnly.value = this.isTypeOnlyImportOrExportDeclaration(file, decl)
      ? { kind: TypeOnlyDeclarationKind.Alias, first: sym, second: file, third: decl }
      : exportStarDeclaration !== null
        ? { kind: TypeOnlyDeclarationKind.ExportStar, first: exportStarDeclaration[0], second: exportStarDeclaration[1] }
        : null;
  }

  /**
   * `resolveExternalModuleSymbol(module, dontResolveAlias)`: `module`, or its `export =` symbol,
   * unresolved.
   */
  externalModuleSymbol(module: Sym): Sym {
    return this.export(module, export_equals) ?? module;
  }

  /** `IsAliasSymbolDeclaration` */
  isAliasSymbolDeclaration(file: FileId, decl: Decl): boolean {
    switch (decl.kind) {
      case DeclKind.ImportDefault:
      case DeclKind.ImportNamespace:
      case DeclKind.ImportSpec:
      case DeclKind.ImportEquals:
      case DeclKind.ExportSpec:
      case DeclKind.ExportStarAs:
      case DeclKind.UmdGlobal:
      case DeclKind.Require:
        return true;
      default: {
        const hir = this.hir(file);
        const likeExpression = aliasLikeExpression(hir, decl);
        return likeExpression !== null && expressionIsAlias(hir, likeExpression);
      }
    }
  }

  /**
   * `getDeclarationOfAliasSymbol`: the last alias declaration of `sym`, in whichever file it is.
   * `Symbol.decls` also lists the declarations `declareSymbolEx` rejected, which aren't
   * declarations of the symbol. An import excludes every other alias (`AliasExcludes`), so an
   * import that follows an alias declaration was rejected.
   */
  declarationOfAliasSymbol(sym: Sym): [FileId, Decl] | null {
    const decls = this.declsOf(sym);
    const all = listDeref<[FileId, Decl]>(decls);
    if (all.length === 1) {
      const file = all[0][0];
      const decl = all[0][1];
      const isAlias = this.isAliasSymbolDeclaration(file, decl);
      return isAlias ? [file, decl] : null;
    }
    const end = listDeref<[FileId, Decl]>(decls).length;
    let found: [u32, Decl] | null = null;
    for (let item = end - 1; item >= 0; item--) {
      const f = (i: usize): [FileId, Decl] | null => {
        const [file, decl] = listDeref<[FileId, Decl]>(decls)[i];
        if (!this.isAliasSymbolDeclaration(file, decl)) return null;
        let isImport: boolean;
        switch (decl.kind) {
          case DeclKind.ImportDefault:
          case DeclKind.ImportNamespace:
          case DeclKind.ImportSpec:
          case DeclKind.ImportEquals:
          case DeclKind.Require:
            isImport = true;
            break;
          default:
            isImport = false;
        }
        let isRejected = isImport;
        if (isRejected) {
          const decls2 = listDeref<[FileId, Decl]>(decls);
          isRejected = anyFrom(0, i, i2 => {
            const decl = decls2[i2];
            const other = decl[0];
            return other === file && this.isAliasSymbolDeclaration(other, decl[1]);
          });
        }
        return !isRejected ? [file, decl] : null;
      };
      const fileId = f(item);
      if (fileId !== null) {
        found = fileId;
        break;
      }
    }
    return found;
  }

  /**
   * `isShorthandAmbientModuleSymbol`: true if `ValueDeclaration`, which is the first of several
   * module declarations, is `declare module "m";`.
   */
  isShorthandAmbientModuleSymbol(module: Sym): boolean {
    const all = listDeref<[FileId, Decl]>(this.declsOf(module));
    const fileId = all.length > 0 ? all[0] : null;
    if (fileId !== null && fileId[1].kind === DeclKind.Module) {
      const file = fileId[0];
      const id = getValueOfDecl(fileId[1]);
      const list = this.hir(file).modules;
      if (!(list !== null ? list.all() : [])[id].hasBody) return true;
    }
    return false;
  }

  /** See `Resolve.aliasLinks`. */
  aliasLinks(sym: Sym): AliasSymbolLinks {
    if (this.isLinked) return this.aliasLinksSym(sym);
    return resolveBeforeLink<AliasSymbolLinks>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return resolver.aliasLinks(sym);
    });
  }

  /** See `Resolve.aliasTarget`. */
  aliasTarget(sym: Sym): Sym | null {
    if (this.isLinked) return aliasTarget(this, sym);
    return resolveBeforeLink<Sym | null>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return aliasTarget(resolver, sym);
    });
  }

  /** See `Resolve.isNamedImportFromExportEquals`. */
  isNamedImportFromExportEquals(sym: Sym): boolean {
    if (this.isLinked) return isNamedImportFromExportEquals_ProgramLinked(this, sym);
    return resolveBeforeLink<boolean>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return isNamedImportFromExportEquals(resolver, sym);
    });
  }

  /** See `Resolve.mayBePropertyOfExportEquals`. */
  mayBePropertyOfExportEquals(sym: Sym): boolean {
    if (this.isLinked) return mayBePropertyOfExportEquals_ProgramLinked(this, sym);
    return resolveBeforeLink<boolean>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return mayBePropertyOfExportEquals(resolver, sym);
    });
  }

  /** See `Resolve.moduleExport`. */
  moduleExport(module: Sym, name: SemaAtom): Sym | null {
    if (this.isLinked) return moduleExport_ProgramLinked(this, module, name);
    return resolveBeforeLink<Sym | null>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return moduleExport(resolver, module, name);
    });
  }

  /** See `Resolve.moduleExportsExport`. */
  moduleExportsExport(symbol: Sym): Sym | null {
    if (this.isLinked) return moduleExportsExport_ProgramLinked(this, symbol);
    return resolveBeforeLink<Sym | null>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return moduleExportsExport(resolver, symbol);
    });
  }

  /** See `Resolve.moduleValue`. */
  moduleValue(module: Sym): Sym {
    if (this.isLinked) return moduleValue_ProgramLinked(this, module);
    return resolveBeforeLink<Sym>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return moduleValue(resolver, module);
    });
  }

  /** See `Resolve.namespaceMember`. */
  namespaceMember(container: Sym, name: SemaAtom): Sym | null {
    if (this.isLinked) return namespaceMember_ProgramLinked(this, container, name);
    return resolveBeforeLink<Sym | null>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return namespaceMember(resolver, container, name);
    });
  }

  /** See `Resolve.resolve`. */
  resolve(file: FileId, scope: ScopeId, name: SemaAtom, meaning: SymFlags, reportsErrors: boolean): Sym | null | ThrownU32AndMemberId {
    if (this.isLinked) {
      const result = resolve_ProgramLinked(this, file, scope, name, meaning, reportsErrors);
      if (result instanceof ThrownU32AndMemberId) return result;
      return result;
    }
    const result = resolveBeforeLink_ResultOptionSymU32AndMemberIdFn(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      const result2 = resolve(resolver, file, scope, name, meaning, reportsErrors);
      if (result2 instanceof ThrownU32AndMemberId) return result2;
      return result2;
    });
    if (result instanceof ThrownU32AndMemberId) return result;
    return result;
  }

  /** See `Resolve.resolveEntity`. */
  resolveEntity(file: FileId, scope: ScopeId, names: Lasting<SemaAtom[]>, meaning: SymFlags): Sym | null {
    if (this.isLinked) return resolveEntity_ProgramLinked(this, file, scope, names, meaning);
    return resolveBeforeLink<Sym | null>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return resolveEntity(resolver, file, scope, names, meaning);
    });
  }

  /** See `Resolve.resolveName`. */
  resolveName(file: FileId, scope: ScopeId, name: SemaAtom, meaning: SymFlags): Sym | null {
    if (this.isLinked) return resolveName(this, file, scope, name, meaning, resolve_ProgramLinked);
    return resolveBeforeLink<Sym | null>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return resolveName(resolver, file, scope, name, meaning, resolve);
    });
  }

  /** See `Resolve.resolveSymbol`. */
  resolveSymbol(symbol: Sym): Sym | null {
    if (this.isLinked) return resolveSymbol_ProgramLinked(this, symbol);
    return resolveBeforeLink<Sym | null>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return resolveSymbol(resolver, symbol);
    });
  }

  /** See `Resolve.symbolFlagsEx`. */
  symbolFlagsEx(symbol: Sym, excludeTypeOnlyMeanings: boolean, excludeLocalMeanings: boolean): SymFlags {
    if (this.isLinked) return symbolFlagsEx_ProgramLinked(this, symbol, excludeTypeOnlyMeanings, excludeLocalMeanings);
    return resolveBeforeLink<SymFlags>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return symbolFlagsEx(resolver, symbol, excludeTypeOnlyMeanings, excludeLocalMeanings);
    });
  }

  /** See `Resolve.typeOnlyExportStar`. */
  typeOnlyExportStar(module: Sym, name: SemaAtom): [FileId, StmtId] | null {
    if (this.isLinked) return typeOnlyExportStar_ProgramLinked(this, module, name);
    return resolveBeforeLink<[FileId, StmtId] | null>(() => {
      const resolver = pinned(AliasResolver.new(this, null));
      return typeOnlyExportStar(resolver, module, name);
    });
  }
}

/** A package of declarations that a build names by itself where the project's `types` do not. */
const enum TypesNamedByBuild {
  Bun,
  /** Bun's types refer to Node's, which refer to undici's. */
  Node,
}

/** `Files.globalType` */
class GlobalType implements Value {
  constructor(
    /** `getGlobalTypeSymbol` */
    readonly symbol: Sym | null,
    /** The number of its type parameters. `u8::MAX`: it isn't a class or interface. */
    readonly arity: u8,
  ) {}
}

/**
 * Results derived from the symbol merge. `whole` is filled at the end of the merge, the others by
 * `link`. Until the merge has ended the tables have zero capacity, so nothing is stored.
 */
class Memo implements Value {
  constructor(
    /** Maps each `MERGED` symbol to the symbol it's a part of, which may be itself. */
    readonly whole: Inline<Pinned<SymbolsBySymbol>>,
    /** `symbolFlags` of an alias, with `FLAGS_KNOWN` set. */
    readonly symbolFlags: Inline<Pinned<WordsBySymbol>>,
    /** The declarations of a symbol that has several. */
    readonly decls: Inline<Pinned<ValuesBySymbol<Lasting<[FileId, Decl][]>>>>,
    /** `moduleSymbolLinks` */
    readonly moduleLinks: Inline<Pinned<ValuesBySymbol<Pinned<ModuleSymbolLinks>>>>,
  ) {}

  moved(): Memo {
    return new Memo(this.whole.moved(), this.symbolFlags.moved(), this.decls.moved(), this.moduleLinks.moved());
  }

  become(this: Pinned<Memo>, other: Memo): void {
    this.whole.become(other.whole);
    this.symbolFlags.become(other.symbolFlags);
    this.decls.become(other.decls);
    this.moduleLinks.become(other.moduleLinks);
  }

  static new(symbols: Bases): Memo {
    "use inline";
    return new Memo(
      /* whole */ SymbolsBySymbol.new(symbols),
      WordsBySymbol.new(symbols),
      ValuesBySymbol.new(symbols),
      /* moduleLinks */ ValuesBySymbol.new(symbols),
    );
  }
}

/** `ExportCollision`, one for each of its `exportsWithDuplicate`: 2308. */
export class ExportCollision implements Value {
  constructor(
    /** The `export *` that exports `name` again. */
    readonly duplicate: [FileId, StmtId],
    /** The `export *` that exported it first. `specifierText` is its specifier. */
    readonly first: [FileId, StmtId],
    readonly name: SemaAtom,
    /** `targetSymbol` and `sourceSymbol`. */
    readonly symbols: [Sym, Sym],
    /**
     * True if only types can tell whether both `resolveSymbol` to the same symbol
     * (`Resolve.mayNeedTypesToResolve`). If they do, there's no error.
     */
    readonly needsTypes: boolean,
  ) {}
}

/** `ModuleSymbolLinks`. Allocated in the arena of the thread that computes them. */
export class ModuleSymbolLinks implements Value {
  constructor(
    /** `getMergedSymbol` of each entry of `resolvedExports`. During the symbol merge, the entries themselves. */
    readonly resolvedExports: Inline<Pinned<SymbolMap>>,
    /** The entries of `resolvedExports` that aren't their own merged symbol. */
    public unmergedExports: Lasting<[SemaAtom, Sym][]>,
    /** `typeOnlyExportStarMap`: the `export type *`. */
    readonly typeOnlyExportStarMap: Inline<Pinned<HashbrownMapHashMap<SemaAtom, [FileId, StmtId], typeof AtomOfU32>>>,
    /**
     * The errors `getExportsOfModuleWorker` reports, for the `export *` declarations of the module and of every module
     * that `visit` reaches from there. A module that was already visited exports nothing the second time, so these
     * aren't the errors that module would get on its own.
     */
    public exportCollisions: Lasting<ExportCollision[]>,
    /** The modules that `visit` came to, in its order, if there are several and `Resolve.finishedVisit` may take `resolvedExports` for what `visit` returns for the module. */
    public visited: Lasting<Sym[]>,
    /** A clone that nothing was merged into has the same links. See `Files.moduleOfClone`. */
    public isSharedByClones: boolean,
  ) {}

  moved(): ModuleSymbolLinks {
    return new ModuleSymbolLinks(
      this.resolvedExports.moved(),
      this.unmergedExports,
      this.typeOnlyExportStarMap.moved(),
      this.exportCollisions,
      this.visited,
      this.isSharedByClones,
    );
  }

  become(this: Pinned<ModuleSymbolLinks>, other: ModuleSymbolLinks): void {
    this.resolvedExports.become(other.resolvedExports);
    this.unmergedExports = other.unmergedExports;
    this.typeOnlyExportStarMap.become(other.typeOnlyExportStarMap);
    this.exportCollisions = other.exportCollisions;
    this.visited = other.visited;
    this.isSharedByClones = other.isSharedByClones;
  }

  swapWith(this: Pinned<ModuleSymbolLinks>, other: Pinned<ModuleSymbolLinks>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  /** The links of a symbol that exports nothing. Doesn't allocate. */
  static emptyIn(): ModuleSymbolLinks {
    "use inline";
    return new ModuleSymbolLinks(
      /* resolvedExports */ SymbolMap.newIn(),
      /* unmergedExports */ [],
      /* typeOnlyExportStarMap */ mapIn(AtomOfU32),
      /* exportCollisions */ [],
      /* visited */ [],
      /* isSharedByClones */ false,
    );
  }

  /** `resolvedExports[name]` */
  exportInTable(this: Pinned<ModuleSymbolLinks>, name: SemaAtom): Sym | null {
    const unmerged = this.unmergedExports.find(item => item[0] === name) ?? null;
    if (unmerged !== null) return unmerged[1];
    return this.resolvedExports.get(name);
  }

  /** `resolvedExports` is what `visit` would return for the module: it has been to none of `visited` yet. */
  isWhatWouldBeReturned(this: Pinned<ModuleSymbolLinks>, visit: Pinned<ExportsVisit>): boolean {
    return (
      this.visited.length !== 0 &&
      this.unmergedExports.length === 0 &&
      this.visited.every(x => !visit.visitedSymbols.all().some(other => other.equals(x)))
    );
  }
}

/** The state of `getExportsOfModuleWorker` while `visit` traverses the modules. */
class ExportsVisit implements Value {
  constructor(
    readonly visitedSymbols: Inline<Pinned<Vec<Sym>>>,
    readonly listedSymbols: Inline<Pinned<HashSet<Sym, typeof OfSym>>>,
    readonly nonTypeOnlyModules: Inline<Pinned<Vec<Sym>>>,
    /** Becomes `ModuleSymbolLinks.typeOnlyExportStarMap`. */
    readonly typeOnlyExportStarMap: Inline<Pinned<HashbrownMapHashMap<SemaAtom, [FileId, StmtId], typeof AtomOfU32>>>,
    readonly exportCollisions: Inline<Pinned<Vec<ExportCollision>>>,
    /** Two `export *` of one module have led to one name, so symbols were resolved. */
    public foundDuplicateName: boolean,
    /** An `export *` has led back to the module that the visit began at. */
    public hasReturned: boolean,
  ) {}
}

/** Not a symbol flag. */
const FLAGS_KNOWN: u32 = (1 << 31) >>> 0;

/** `Files.eachExport`. One of the two lists is empty. */
export class Exports implements Value {
  constructor(
    readonly files: Files,
    public file: FileId,
    /** As produced by the binder. */
    public own: Lasting<[SemaAtom, SymbolId][]>,
    public merged: Lasting<[SemaAtom, Sym][]>,
    /** Yields the symbols as they are in the table. Otherwise yields `getMergedSymbol` of each. */
    readonly isAsInTable: boolean,
  ) {}

  next(this: Pinned<Exports>): [SemaAtom, Sym] | null {
    const left = this.own;
    if (left.length > 0) this.own = subarray(left, 1);
    if (left.length > 0) {
      const name = left[0][0];
      const id = left[0][1];
      if (this.isAsInTable) return [name, new Sym(this.file, id)];
    }
    if (left.length > 0) {
      const name = left[0][0];
      const id = left[0][1];
      return [name, this.files.sym(this.file, id)];
    }
    const left2 = this.merged;
    if (left2.length > 0) this.merged = subarray(left2, 1);
    if (left2.length > 0) {
      const name = left2[0][0];
      const symbol = left2[0][1];
      if (!this.isAsInTable) return [name, this.files.canonical(symbol)];
    }
    const merged = left2.length > 0 ? left2[0] : null;
    return merged;
  }
}

/** A resolved entry of `resolutionsInFile`, and what the loader does with it. */
export class Resolution implements Value {
  constructor(
    public spec: SemaAtom,
    public mode: ResolutionMode,
    /** The file `parseTask.load` reads for `ResolvedFileName`: `getParseFileRedirect` of it, or else the file itself. */
    public path: Bytes,
    /** `path`'s number from `prefetchFiles`, or `NOT_NUMBERED`. */
    public number: u32,
    /** `shouldAddFile`, and there is a file to read. */
    public shouldAddFile: boolean,
    /** `increaseDepth` */
    public increasesDepth: boolean,
    /** `packageId` of the task for `path`. `redirectedParseTask` has none. */
    public packageId: PackageId | null,
    /**
     * `resolveExternalModule` calls `GetSourceFileForResolvedModule` for it. Otherwise it resolves
     * to no file, even if the file is in the program.
     */
    public isImportable: boolean,
    /** The error of `parseTask.load` for an extension that the program doesn't support. The file isn't read. */
    public unsupportedExtension: UnsupportedExtension | null,
  ) {}

  moved(): Resolution {
    return new Resolution(
      this.spec,
      this.mode,
      this.path,
      this.number,
      this.shouldAddFile,
      this.increasesDepth,
      this.packageId,
      this.isImportable,
      this.unsupportedExtension,
    );
  }

  become(this: Pinned<Resolution>, other: Resolution): void {
    this.spec = other.spec;
    this.mode = other.mode;
    this.path = other.path;
    this.number = other.number;
    this.shouldAddFile = other.shouldAddFile;
    this.increasesDepth = other.increasesDepth;
    this.packageId = other.packageId;
    this.isImportable = other.isImportable;
    this.unsupportedExtension = other.unsupportedExtension;
  }

  copy(): Resolution {
    return new Resolution(
      this.spec,
      this.mode,
      this.path,
      this.number,
      this.shouldAddFile,
      this.increasesDepth,
      this.packageId,
      this.isImportable,
      this.unsupportedExtension,
    );
  }
}

/**
 * `Resolution.number` of a path that `prefetchFiles` didn't number. It numbers each distinct path it
 * encounters, so equal numbers mean identical bytes. The loader threads compare paths anyway to
 * find new files. The single thread that assigns file ids then only has to compare numbers.
 */
export const NOT_NUMBERED: u32 = 0xffffffff;

/**
 * Data that `Files.load` records about a module while finishing it. A list of these is small enough to walk on one
 * thread.
 */
class ModuleSummary implements Value {
  constructor(
    public fileName: Bytes,
    public packageJsonDirectory: SemaAtom,
    /** `sourceFileMayBeEmitted` */
    public mayBeEmitted: boolean,
    /** Hash of the lowercased file name. 0 on a case-insensitive file system, where it isn't used. */
    public hashOfName: u64,
    /** Length of `Bound.symbols`. */
    public symbols: usize,
    /** `identifiers` and `typeNodes` become the file's entry in `Files.sizes`. */
    public identifiers: u32,
    public typeNodes: u32,
    public edges: Lasting<FileId[]>,
    public isLib: boolean,
    /** `edges`, followed by the files it imports. */
    readonly targets: Inline<Pinned<Vec<FileId>>>,
    /** Sources of referenced projects that it imports, each with the declaration file that's read instead. */
    readonly builtImports: Inline<Pinned<Vec<[SemaAtom, FileId]>>>,
    /**
     * The module is a leaf (`Module.isLeaf`) unless a file refers to it, or it imports from an ambient module that
     * re-exports from a relative name.
     */
    public mayBeLeaf: boolean,
    /** See `Module.isReadByEveryTask`. */
    public listsDeclarationsForEveryTask: boolean,
    public mayBeUnread: boolean,
    /** And it imports from no ambient module that re-exports from a relative name. */
    public isUnreadUnlessReached: boolean,
    /** It declares globals or ambient modules, or augments them. */
    public declaresGlobals: boolean,
    /**
     * How many of `targets` a declaration of it can refer to: all but the code that its import sites load. All of them in a
     * file outside the types program, whose imports get their types from that code.
     */
    public targetsOfDeclarations: usize,
  ) {}

  moved(): ModuleSummary {
    return new ModuleSummary(
      this.fileName,
      this.packageJsonDirectory,
      this.mayBeEmitted,
      this.hashOfName,
      this.symbols,
      this.identifiers,
      this.typeNodes,
      this.edges,
      this.isLib,
      this.targets.moved(),
      this.builtImports.moved(),
      this.mayBeLeaf,
      this.listsDeclarationsForEveryTask,
      this.mayBeUnread,
      this.isUnreadUnlessReached,
      this.declaresGlobals,
      this.targetsOfDeclarations,
    );
  }

  become(this: Pinned<ModuleSummary>, other: ModuleSummary): void {
    this.fileName = other.fileName;
    this.packageJsonDirectory = other.packageJsonDirectory;
    this.mayBeEmitted = other.mayBeEmitted;
    this.hashOfName = other.hashOfName;
    this.symbols = other.symbols;
    this.identifiers = other.identifiers;
    this.typeNodes = other.typeNodes;
    this.edges = other.edges;
    this.isLib = other.isLib;
    this.targets.become(other.targets);
    this.builtImports.become(other.builtImports);
    this.mayBeLeaf = other.mayBeLeaf;
    this.listsDeclarationsForEveryTask = other.listsDeclarationsForEveryTask;
    this.mayBeUnread = other.mayBeUnread;
    this.isUnreadUnlessReached = other.isUnreadUnlessReached;
    this.declaresGlobals = other.declaresGlobals;
    this.targetsOfDeclarations = other.targetsOfDeclarations;
  }
}

class UnsupportedExtension implements Value {
  constructor(
    readonly code: u32,
    /** The first specifier in the file that is resolved like this, if there is one. */
    readonly span: [u32, u32] | null,
  ) {}
}

/** `parseAndBind`'s result for a package file. It's the same for every copy of the file that has the same text. */
export class Parse {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    /** It's shared with the other programs of the `Run`, and `renamePrivateNames` has already run. */
    public isShared: boolean,
  ) {}
}

/** Everything `parseAndBind` takes for a file besides its path and its text. */
export class ParseKey implements Value {
  constructor(
    readonly options: ParseOptions,
    readonly scriptKind: ScriptKind | null,
    public isLib: boolean,
    readonly specifiesEsm: boolean,
    /** `Host.origin` */
    readonly origin: usize,
    /** The text is `Host.readPartSeenByEveryFile`. */
    readonly isPart: boolean,
  ) {}

  equals(this: Pinned<ParseKey>, parseKey: Pinned<ParseKey>): boolean {
    return (
      this.options.equals(parseKey.options) &&
      this.scriptKind === parseKey.scriptKind &&
      this.isLib === parseKey.isLib &&
      this.specifiesEsm === parseKey.specifiesEsm &&
      this.origin === parseKey.origin &&
      this.isPart === parseKey.isPart
    );
  }
}

/**
 * State shared by the programs of one request: the names, and each file parsed and bound once. Two
 * programs share a file if its path and its `ParseKey` are equal. It's read once, since a file
 * doesn't change during a request. The programs may run concurrently.
 */
export class Run implements Value {
  readonly parsesAt: Inline<Lasting<usize[]>, 1>;

  get parses(): usize {
    return this.parsesAt[0];
  }

  set parses(x: usize) {
    this.parsesAt[0] = x;
  }

  readonly bytesAt: Inline<Lasting<usize[]>, 1>;

  get bytes(): usize {
    return this.bytesAt[0];
  }

  set bytes(x: usize) {
    this.bytesAt[0] = x;
  }

  readonly originsAt: Inline<Lasting<usize[]>, 1>;

  get origins(): usize {
    return this.originsAt[0];
  }

  set origins(x: usize) {
    this.originsAt[0] = x;
  }

  constructor(
    readonly session: Pinned<Session>,
    /** `Interner.inCommon` */
    readonly atoms: Pinned<Interner>,
    /**
     * By path. The last element is true if the file couldn't be read: see `Host.readSource`.
     * Allocated in `session`, like the files that it holds.
     */
    readonly parsed: ShardedMapOfBytes<Pinned<GuardedBy<Pinned<Vec<[Pinned<ParseKey>, Parse, boolean]>>, never>>>,
    /** The paths (`tspath.Path`) whose text differs from what's on disk. They're parsed separately for each program. */
    readonly provided: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    /** Only declaration files are shared. Every other file is parsed for each program and freed with it. */
    readonly onlyDeclarationFiles: boolean,
    parses: usize,
    bytes: usize,
    /** The first `Host.origin` number that isn't taken. */
    origins: usize,
  ) {
    this.parsesAt = [parses];
    this.bytesAt = [bytes];
    this.originsAt = [origins];
  }

  static new(session: Pinned<Session>, provided: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>): Run {
    "use inline";
    return new Run(
      session,
      /* atoms */ Interner.inCommon(session),
      /* parsed */ ShardedMapOfBytes.new(),
      provided.moved(),
      /* onlyDeclarationFiles */ false,
      /* parses */ 0,
      /* bytes */ 0,
      /* origins */ 1,
    );
  }

  /** Makes the programs share only declaration files. */
  sharingOnlyDeclarationFiles(this: Pinned<Run>): Run {
    "use inline";
    return new Run(
      this.session,
      this.atoms,
      this.parsed,
      this.provided.moved(),
      /* onlyDeclarationFiles */ true,
      this.parsesAt[0],
      this.bytesAt[0],
      this.originsAt[0],
    );
  }

  /** Reserves `count` numbers for `Host.origin` that no other host of the request uses, and returns the first. */
  withOrigins(this: Pinned<Run>, count: usize): usize {
    "use inline";
    let was: usize = this.originsAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(this.originsAt, 0, was, was + count);
      isDone = old === was;
      was = old;
    }
    return was;
  }

  /** Bytes allocated for the parsed files. */
  getBytes(this: Pinned<Run>): usize {
    return this.bytesAt[0];
  }

  /** How many files have been parsed. */
  getParses(this: Pinned<Run>): usize {
    return this.parsesAt[0];
  }

  /** True if the file at `path` is shared by all programs. */
  hasFile(this: Pinned<Run>, host: DynHost, path: Bytes): boolean {
    const isShared = !this.onlyDeclarationFiles || (isDeclarationFileName(path) && host.scriptKind(path) === null);
    if (!isShared) return false;
    if (this.provided.all.length === 0) return true;
    const value = cowDeref_U8s(toPath(path, host.isCaseSensitive()));
    return !this.provided.hasBytes(value);
  }

  /** True if `parse` may be able to answer for `path` without its text. */
  has(this: Pinned<Run>, path: Bytes): boolean {
    "use inline";
    return this.parsed.get(path) !== null;
  }

  parse(this: Pinned<Run>, host: DynHost, path: Bytes, key: Pinned<ParseKey>, text: Cow<Bytes, Pinned<Buf>> | null): Parse {
    const pathParses2 = this.parsed.get(path);
    const pathParses =
      pathParses2 ??
      this.parsed.insert(
        path,
        GuardedBy.new<Pinned<Vec<[Pinned<ParseKey>, Parse, boolean]>>, never>(new Vec<[Pinned<ParseKey>, Parse, boolean]>()),
      );
    // Held until the file is parsed, so a program that reaches it at the same time waits.
    using pathParses3 = pathParses.lock();
    const found = pathParses3.unsynchronizedValue.all().find(item => item[0].equals(key)) ?? null;
    if (found !== null) {
      // Each program has to report the unreadable file, so this host's read has to fail too.
      if (found[2] && text === null && this.onlyDeclarationFiles) host.readSource(path);
      return found[1];
    }
    let was: usize = this.parsesAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(this.parsesAt, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    // Only this thread allocates in it.
    const before = 0;
    const text2 = text ?? readTypesFile(host, key.isPart, path);
    const isUnreadable = cowDeref_U8s(text2).length === 0 && host.read(path) === null;
    const [hir, bound]: [Pinned<FileInInArena>, Pinned<BoundInInArena>] = Files.parseAndBind(
      host,
      key.options,
      this.atoms,
      path,
      key.isLib,
      key.specifiesEsm,
      text2,
      key.isPart ? BindTime.PartNow : BindTime.Now,
    );
    renamePrivateNames(hir, bound, this.atoms, path);
    // Nothing ever drops the `Parse`.
    const ref = new Ref<Cow<Bytes, Pinned<Buf>>>(hir.text);
    keepList_U8(this.session, ref);
    hir.text = ref.value;
    const ref2 = new Ref<Cow<Lasting<Diagnostic[]>, Pinned<Records<Diagnostic>>>>(hir.diagnostics);
    keepList_HirDiagnostic(this.session, ref2);
    hir.diagnostics = ref2.value;
    const ref3 = new Ref<Cow<Lasting<[MemberId, Bytes][]>, Pinned<Vec<[MemberId, Bytes]>>>>(hir.jsdocMemberComments);
    keepList<[MemberId, Bytes]>(this.session, ref3);
    hir.jsdocMemberComments = ref3.value;
    const ref4 = new Ref<Cow<Lasting<[FnId, Pinned<Diagnostic>][]>, Pinned<Vec<[FnId, Pinned<Diagnostic>]>>>>(hir.jsdocParamErrors);
    keepList<[FnId, Pinned<Diagnostic>]>(this.session, ref4);
    hir.jsdocParamErrors = ref4.value;
    const parse = alloc<Parse>(new Parse(hir, bound, true));
    pathParses3.unsynchronizedValue.push([key, parse, isUnreadable]);
    const more = Math.max(0 - before, 0);
    let was2: usize = this.bytesAt[0];
    let isDone2 = false;
    while (!isDone2) {
      const old = Relaxed.compareExchange(this.bytesAt, 0, was2, was2 + more);
      isDone2 = old === was2;
      was2 = old;
    }
    return parse;
  }
}

/**
 * Moves an owned `list` into the session and borrows it back. The list is heap-allocated and a
 * program's files are never dropped, so it would leak otherwise.
 */
export function keepList<T_>(session: Pinned<Session>, list: Ref<Cow<Lasting<T_[]>, Pinned<Vec<T_>>>>): void {
  const x = list.value;
  if (x.kind === CowKind.Owned) {
    const owned = x.value;
    if (owned.length !== 0) {
      list.value = { kind: CowKind.Borrowed, value: pinned(owned.taken()).all() } as Cow<Lasting<T_[]>, Pinned<Vec<T_>>>;
    }
  }
}

/**
 * Moves an owned `list` into the session and borrows it back. The list is heap-allocated and a
 * program's files are never dropped, so it would leak otherwise.
 */
export function keepList_HirDiagnostic(session: Pinned<Session>, list: Ref<Cow<Lasting<Diagnostic[]>, Pinned<Records<Diagnostic>>>>): void {
  const x = list.value;
  if (x.kind === CowKind.Owned) {
    const owned = x.value;
    if (owned.length !== 0) {
      const x = pinned(owned.taken());
      list.value = { kind: CowKind.Borrowed, value: x.all() } as Cow<Lasting<Diagnostic[]>, Pinned<Records<Diagnostic>>>;
    }
  }
}

/**
 * Moves an owned `list` into the session and borrows it back. The list is heap-allocated and a
 * program's files are never dropped, so it would leak otherwise.
 */
function keepList_U8(session: Pinned<Session>, list: Ref<Cow<Bytes, Pinned<Buf>>>): void {
  const x = list.value;
  if (x.kind === CowKind.Owned) {
    const owned = x.value;
    if (owned.length !== 0) {
      list.value = { kind: CowKind.Borrowed, value: pinned(owned.taken()).bytes() } as Cow<Bytes, Pinned<Buf>>;
    }
  }
}

/** `'r`: the paths belong to the `Resolver`. */
export class Loaded implements Value {
  constructor(
    /** Without `hir` and `bound` if `parse` has them. Boxed because it's large and moves from list to list. */
    public module: Pinned<ModuleWithTrees>,
    /** Argument for `Prefetch.takeParse`: the `Parse` it shares with the other copies of the file. */
    public parse: u32 | null,
    readonly imports: Inline<Pinned<Records<Resolution>>>,
    /** (path, is a lib, `increaseDepth`, `packageId`) */
    readonly references: Inline<Pinned<Vec<[Bytes, boolean, boolean, PackageId | null]>>>,
    /** `Resolution.number` for each of `references`. Empty if they aren't numbered. */
    readonly referenceNumbers: Inline<Pinned<Vec<u32>>>,
    /**
     * The `/// <reference lib>` to a library that's replaced by a file with an extension that the program doesn't
     * support: its span, the file, and the error of `parseTask.load`. The file isn't read.
     */
    readonly unsupportedLibs: Inline<Pinned<Vec<[u32, u32, Bytes, u32]>>>,
    /** `typeResolutionsTrace` */
    readonly typeResolutionsTrace: Inline<Pinned<Records<DiagAndArgs>>>,
    /** `resolutionsTrace` */
    readonly resolutionsTrace: Inline<Pinned<Records<DiagAndArgs>>>,
  ) {}

  moved(): Loaded {
    return new Loaded(
      this.module,
      this.parse,
      this.imports.moved(),
      this.references.moved(),
      this.referenceNumbers.moved(),
      this.unsupportedLibs.moved(),
      this.typeResolutionsTrace.moved(),
      this.resolutionsTrace.moved(),
    );
  }
}

/** A file for `Files.prefetchFiles` to load. */
export class ToLoad implements Value {
  constructor(
    readonly path: Bytes,
    readonly isLib: boolean,
    /** Index of its `PackageId` in `PrefetchState.slots`. */
    readonly package_: u32 | null,
  ) {}
}

/** `Files.prefetchFiles`'s state for all copies of one package file. */
const enum ParseSlotKind {
  /**
   * A thread is parsing one copy. These other copies were read in the meantime. They're moved
   * back to `ready` when the parse is done.
   */
  InProgress,
  Done,
}
type ParseSlot =
  | { readonly kind: ParseSlotKind.InProgress; readonly value: Pinned<Vec<[ToLoad, Cow<Bytes, Pinned<Buf>> | null]>> }
  | { readonly kind: ParseSlotKind.Done; readonly parse: Parse; readonly specifiesEsm: boolean; readonly path: Bytes };

/**
 * The module names of a file that has many, for `Files.prefetchFiles`. A barrel file can name ten thousand modules, and none
 * of their files is known until its names are resolved. So the threads that have nothing to load resolve some of them,
 * which fills the resolver's cache. The thread that loads the file then finds them there.
 */
class NamesToResolve implements Value {
  readonly nextAt: Inline<Lasting<usize[]>, 1>;

  get next(): usize {
    return this.nextAt[0];
  }

  set next(x: usize) {
    this.nextAt[0] = x;
  }

  constructor(
    /** The file. */
    readonly path: Bytes,
    readonly names: Inline<Pinned<Vec<[SemaAtom, ResolutionMode]>>>,
    /** The index of the first name that no thread has taken. */
    next: usize,
  ) {
    this.nextAt = [next];
  }
}

/** The parts of a step in the load of one long file, for the threads that have nothing to load. */
class SharedStep implements Value {
  readonly nextAt: Inline<Lasting<usize[]>, 1>;

  get next(): usize {
    return this.nextAt[0];
  }

  set next(x: usize) {
    this.nextAt[0] = x;
  }

  readonly hasPanickedAt: Inline<Lasting<boolean[]>, 1>;

  get hasPanicked(): boolean {
    return this.hasPanickedAt[0];
  }

  set hasPanicked(x: boolean) {
    this.hasPanickedAt[0] = x;
  }

  constructor(
    /** Valid until `left` is 0. */
    readonly work: ((a: usize) => void) | null,
    readonly count: usize,
    /** The index of the first part that no thread has taken. */
    next: usize,
    /** How many parts haven't ended. */
    readonly left: Inline<Pinned<GuardedBy2<usize>>>,
    readonly hasEnded: Condition,
    hasPanicked: boolean,
  ) {
    this.nextAt = [next];
    this.hasPanickedAt = [hasPanicked];
  }

  /** Returns when no part is left to take. */
  help(this: Pinned<SharedStep>): void {
    for (;;) {
      let was: usize = this.nextAt[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(this.nextAt, 0, was, was + 1);
        isDone = old === was;
        was = old;
      }
      const part = was;
      if (part >= this.count) return;
      const work = (): void => {
        this.work!(part);
      };
      if (failureOf(() => work(), ThrownBoxDynAny) instanceof ThrownBoxDynAny) this.hasPanickedAt[0] = true;
      using left = this.left.lock();
      left.unsynchronizedValue--;
      if (left.unsynchronizedValue === 0) this.hasEnded.notifyAll();
    }
  }
}

class PrefetchState implements Value {
  constructor(
    readonly sharedSteps: Inline<Pinned<Vec<Pinned<SharedStep>>>>,
    readonly toResolve: Inline<Pinned<Vec<Pinned<NamesToResolve>>>>,
    readonly toRead: Inline<Pinned<VecDeque<ToLoad>>>,
    /**
     * Files that have been read, with their text. The text is `null` if the run already has the
     * file (see `Run.has`).
     */
    readonly ready: Inline<Pinned<Vec<[ToLoad, Cow<Bytes, Pinned<Buf>> | null]>>>,
    /** Maps each path to its `Resolution.number`: 0, 1, .. in the order the paths are first seen. */
    readonly seen: Inline<Pinned<HashMapHashMap<Bytes, u32, typeof OfBytes4>>>,
    /** Number of files taken from `toRead` that aren't in `done` yet. */
    public inProgress: usize,
    readonly done: Inline<Pinned<HashMapHashMap<Bytes, Pinned<Loaded>, typeof OfBytes4>>>,
    /** The path that `Prefetch.take` is blocked on, or empty. */
    readonly awaited: Inline<Pinned<Buf>>,
    /** Maps `PackageId.String` to an index in `slots`. */
    readonly byPackageId: Inline<Pinned<HashMapHashMap<Pinned<Buf>, u32, typeof OfBuf>>>,
    readonly slots: Inline<Pinned<Vec<ParseSlot | null>>>,
    /** Files read during the code walk, with their stamp from just before the read. */
    readonly readEarly: Inline<Pinned<Vec<[ToLoad, FileStamp]>>>,
    /** Those of `readEarly` that have changed since. */
    readonly stale: Inline<Pinned<Vec<ToLoad>>>,
    /** Files the early load skipped. */
    readonly skippedEarly: Inline<Pinned<Vec<ToLoad>>>,
    public isPaused: boolean,
    /** `addSeed` is still called while threads load. */
    public expectsSeeds: boolean,
  ) {}

  moved(): PrefetchState {
    return new PrefetchState(
      this.sharedSteps.moved(),
      this.toResolve.moved(),
      this.toRead.moved(),
      this.ready.moved(),
      this.seen.moved(),
      this.inProgress,
      this.done.moved(),
      this.awaited.moved(),
      this.byPackageId.moved(),
      this.slots.moved(),
      this.readEarly.moved(),
      this.stale.moved(),
      this.skippedEarly.moved(),
      this.isPaused,
      this.expectsSeeds,
    );
  }

  /**
   * True if there's nothing more to load and no thread is loading. Once true it stays true, because only a thread
   * that's loading a file can find more files.
   */
  isDone(this: Pinned<PrefetchState>): boolean {
    "use inline";
    return this.inProgress === 0 && this.toRead.all.length === this.toRead.head && !this.expectsSeeds;
  }
}

/**
 * The files that `Files.prefetchFiles` loads. One thread consumes them in the order in which they refer
 * to each other. It can start before the last file is loaded.
 *
 * That thread gets the same answers no matter when it asks. A loaded file stays until it's taken, and a file is only
 * reported as not loaded once all files are loaded.
 */
export class Prefetch implements Value {
  constructor(
    readonly state: Pinned<GuardedBy<Pinned<PrefetchState>, never>>,
    /** Wakes the threads that process files, when a file is ready or all files are loaded. */
    readonly hasWork: Condition,
    /**
     * Wakes the threads that only read. It's a separate condvar because they can't do anything
     * with a ready file.
     */
    readonly hasToRead: Condition,
    /**
     * Wakes the thread that calls `take`, and only that thread, when the file it waits for is loaded or all files are. If it waited
     * on `hasWork`, it could consume the single wake-up for a ready file, and that file would never be processed.
     */
    readonly hasLoaded: Condition,
  ) {}

  addSeed(path: Bytes, isLib: boolean): void {
    using state = this.state.lock();
    const next = state.unsynchronizedValue.seen.rows.keys.length >>> 0;
    if (state.unsynchronizedValue.seen.getOrInsert(path, next) === next) {
      const seed = new ToLoad(path, isLib, null);
      if (isLib) state.unsynchronizedValue.toRead.all.insert(state.unsynchronizedValue.toRead.head, seed);
      else state.unsynchronizedValue.toRead.all.push(seed);
      if (state.unsynchronizedValue.expectsSeeds) {
        this.hasToRead.notifyOne();
        this.hasWork.notifyOne();
      }
    }
  }

  /** Each seed is (path, is a lib). */
  static new(seeds: Pinned<Vec<[Bytes, boolean]>>): Prefetch {
    const seen = pinned(HashMapHashMap.default2<Bytes, u32, typeof OfBytes4>(OfBytes4));
    for (const seed of seeds.all()) {
      const next = seen.rows.keys.length >>> 0;
      seen.findOrInsert(seed[0], next);
    }
    const bytess = seeds.all();
    const vec = pinned(new Vec<ToLoad>());
    vec.reserve(bytess.length);
    for (const item of bytess) vec.push(new ToLoad(item[0], item[1], null));
    const toRead = pinned(new VecDeque<ToLoad>(vec.moved(), 0));
    return new Prefetch(
      GuardedBy.new<Pinned<PrefetchState>, never>(
        new PrefetchState(
          new Vec<Pinned<SharedStep>>(),
          new Vec<Pinned<NamesToResolve>>(),
          toRead.moved(),
          /* ready */ new Vec<[ToLoad, Cow<Bytes, Pinned<Buf>> | null]>(),
          seen.moved(),
          /* inProgress */ 0,
          /* done */ HashMapHashMap.default2(OfBytes4),
          /* awaited */ new Buf(),
          /* byPackageId */ HashMapHashMap.default2(OfBuf),
          /* slots */ new Vec<ParseSlot | null>(),
          /* readEarly */ new Vec<[ToLoad, FileStamp]>(),
          /* stale */ new Vec<ToLoad>(),
          /* skippedEarly */ new Vec<ToLoad>(),
          /* isPaused */ false,
          /* expectsSeeds */ false,
        ),
      ),
      /* hasWork */ Condition.new(),
      /* hasToRead */ Condition.new(),
      /* hasLoaded */ Condition.new(),
    );
  }

  isDone(): boolean {
    using made = this.state.lock();
    return made.unsynchronizedValue.isDone();
  }

  static expectingSeeds(): Prefetch {
    const prefetch = Prefetch.new(new Vec<[Bytes, boolean]>());
    using made = prefetch.state.lock();
    made.unsynchronizedValue.expectsSeeds = true;
    return prefetch;
  }

  finishSeeds(): void {
    {
      using made = this.state.lock();
      made.unsynchronizedValue.expectsSeeds = false;
    }
    this.wakeAll();
  }

  wakeAll(): void {
    "use inline";
    this.hasWork.notifyAll();
    this.hasToRead.notifyAll();
  }

  /** A `util::InParallel`. */
  inParallel(count: usize, work: (a: usize) => void, threads: usize): void {
    if (count < 2) {
      for (let item = 0; item < count; item++) work(item);
      return;
    }
    const step = pinned(
      new SharedStep(
        work,
        count,
        /* next */ 0,
        /* left */ GuardedBy2.new<usize>(count).moved(),
        /* hasEnded */ Condition.new(),
        /* hasPanicked */ false,
      ),
    );
    {
      using made = this.state.lock();
      made.unsynchronizedValue.sharedSteps.push(step);
    }
    notifyForWork(this.hasWork, Math.min(count - 1, 11), threads);
    step.help();
    {
      using made = this.state.lock();
      made.unsynchronizedValue.sharedSteps.retain(it => it !== step);
    }
    using left = step.left.lock();
    while (left.unsynchronizedValue > 0) step.hasEnded.waitGuarded(left);
    if (!!step.hasPanickedAt[0]) unreachable();
  }

  hasWorkForMoreThan(loaders: usize): boolean {
    using state = this.state.lock();
    return (
      state.unsynchronizedValue.toRead.all.length - state.unsynchronizedValue.toRead.head + state.unsynchronizedValue.ready.length >
      loaders * PREFETCH_FILES_READ_IN_A_RUN
    );
  }

  /** Makes every `FileLoader.load` that would wait return instead. */
  pause(): void {
    {
      using made = this.state.lock();
      made.unsynchronizedValue.isPaused = true;
    }
    this.wakeAll();
  }

  /** Call when no thread is loading, before `finishEarlyLoad`. The calling thread runs `meanwhile`. */
  findStaleFilesWhile(host: DynHost, meanwhile: () => void): void {
    const made = this.state.lock();
    let readEarly: Pinned<Vec<[ToLoad, FileStamp]>>;
    try {
      readEarly = pinned(made.unsynchronizedValue.readEarly.taken());
    } finally {
      made.drop();
    }
    const stale = GuardedBy.new<Pinned<Vec<ToLoad>>, never>(new Vec<ToLoad>());
    const count = Math.trunc((readEarly.length + FILES_PER_TASK - 1) / FILES_PER_TASK);
    const tasks = pinned(new Vec<Lasting<[ToLoad, FileStamp][]>>());
    tasks.reserve(count);
    for (let i = 0; i < count; i++) {
      tasks.push(subarray(readEarly.room, i * FILES_PER_TASK, Math.min(i * FILES_PER_TASK + FILES_PER_TASK, readEarly.length)));
    }
    const check_ = (task: usize): void => {
      const tasksTask = tasks.room[task];
      for (const [file, stamp] of tasksTask) {
        if (!stamp.equals(FILE_STAMP_IMMUTABLE) && host.fileStamp(file.path)?.equals(stamp) !== true) {
          using made = stale.lock();
          made.unsynchronizedValue.push(file);
        }
      }
    };
    host.parallelWhile(tasks.length, check_, meanwhile);
    let kept: Pinned<GuardedBy<Pinned<PrefetchState>, never>> | null = null;
    let kept2: Pinned<GuardedBy<Pinned<Vec<ToLoad>>, never>> | null = null;
    try {
      const made = stale.lock();
      kept2 = made;
      const x = pinned(made.unsynchronizedValue.taken());
      const made2 = this.state.lock();
      kept = made2;
      made2.unsynchronizedValue.stale.become(x);
    } finally {
      if (kept2 !== null) kept2.drop();
      if (kept !== null) kept.drop();
    }
  }

  /** Call when no thread is loading. */
  finishEarlyLoad(): boolean {
    using state = this.state.lock();
    const unsynchronizedValue = state.unsynchronizedValue;
    const stale = pinned(unsynchronizedValue.stale.taken());
    if (stale.all().some(x => x.package_ !== null)) return false;
    unsynchronizedValue.isPaused = false;
    for (const file of stale.all()) {
      const i = unsynchronizedValue.done.find(file.path);
      if (i !== null) unsynchronizedValue.done.rows.remove_4<Pinned<Loaded>, Vec<Pinned<Loaded>>, Pinned<Loaded>>(i);
    }
    if (stale.length !== 0) {
      const toLoads = stale.all();
      const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
      for (const toLoad of toLoads) set.insert(toLoad.path);
      const readyBefore = unsynchronizedValue.ready.length;
      unsynchronizedValue.ready.retain(([file]) => !set.has(file.path));
      unsynchronizedValue.inProgress -= readyBefore - unsynchronizedValue.ready.length;
    }
    unsynchronizedValue.toRead.all.add(stale.all());
    const drainFrom = unsynchronizedValue.skippedEarly.drainFrom(0);
    unsynchronizedValue.toRead.all.add(drainFrom);
    return true;
  }

  /** Blocks until all files are loaded. */
  wait(): void {
    using state = this.state.lock();
    while (!state.unsynchronizedValue.isDone()) this.hasLoaded.waitGuarded(state);
  }

  /**
   * Blocks until the file at `path` is loaded, then removes and returns it. Returns `null` if
   * `prefetchFiles` doesn't load that file, or loaded it with a different `isLib`.
   */
  take(path: Bytes, isLib: boolean): Pinned<Loaded> | null {
    using state = this.state.lock();
    for (;;) {
      const removeEntryBytes = state.unsynchronizedValue.done.removeEntryBytes(path);
      if (removeEntryBytes !== null) {
        const loaded = removeEntryBytes[1];
        if (loaded.module.module.isLib === isLib) return loaded;
      }
      if (removeEntryBytes !== null) {
        const [path, loaded] = removeEntryBytes;
        state.unsynchronizedValue.done.insert(path, loaded);
        return null;
      }
      if (state.unsynchronizedValue.isDone()) return null;
      state.unsynchronizedValue.awaited.add(path);
      this.hasLoaded.waitGuarded(state);
      state.unsynchronizedValue.awaited.length = 0;
    }
  }

  /** True if `take` would return the file. Call only after `wait`. */
  has(path: Bytes, isLib: boolean): boolean {
    const state = this.state.lock();
    try {
      const loaded = state.unsynchronizedValue.done.get(path);
      return loaded !== null && loaded.module.module.isLib === isLib;
    } finally {
      state.drop();
    }
  }

  /** Call only after `wait`. */
  insert(path: Bytes, loaded: Pinned<Loaded>): void {
    using made = this.state.lock();
    made.unsynchronizedValue.done.insert(path, loaded);
  }

  /** Call only after `wait`. */
  remove(path: Bytes): Pinned<Loaded> | null {
    const made = this.state.lock();
    try {
      const i = made.unsynchronizedValue.done.find(path);
      return i !== null ? made.unsynchronizedValue.done.rows.remove_4<Pinned<Loaded>, Vec<Pinned<Loaded>>, Pinned<Loaded>>(i) : null;
    } finally {
      made.drop();
    }
  }

  /**
   * Removes and returns the parse in `slot`, which is a `Loaded.parse`. Call only after `wait`, when no loader
   * thread still has a clone of the `Arc`. A parse is a few thousand bytes, and this is the first time it's moved.
   */
  takeParse(slot: u32): Parse | null {
    // All threads call this at the same time, so the parse is moved after the lock is released.
    const made = this.state.lock();
    let parseSlot: ParseSlot | null;
    try {
      const old = made.unsynchronizedValue.slots.room[slot];
      made.unsynchronizedValue.slots.room[slot] = null;
      parseSlot = old;
    } finally {
      made.drop();
    }
    if (parseSlot !== null && parseSlot.kind === ParseSlotKind.Done) {
      const parse = parseSlot.parse;
      return parse;
    }
    return null;
  }
}

/** Adjacent paths are in the same directory. */
const PREFETCH_FILES_READ_IN_A_RUN: usize = 16;

const FILES_PER_TASK: usize = 64;

/** What a thread does with the files that are to be loaded. */
export const enum LoadSteps {
  Read,
  Process,
  ReadAndProcess,
}

export function loadStepsReads(self: LoadSteps): boolean {
  return self !== LoadSteps.Process;
}

export function loadStepsProcesses(self: LoadSteps): boolean {
  return self !== LoadSteps.Read;
}

/** The steps of a load, for a host that logs them: `Host.logStepsOfLoad`. */
export class LoggedSteps implements Value {
  constructor(public endStep: ((a: string) => void) | null) {}

  static begin<U extends { logStepsOfLoad(): ((a: string) => void) | null }>(host: U): LoggedSteps {
    return new LoggedSteps(host.logStepsOfLoad());
  }

  /** `step` has run since the steps were made or since the step before it ended. */
  end(this: Pinned<LoggedSteps>, step: string): void {
    "use inline";
    const endStep = this.endStep;
    if (endStep !== null) endStep(step);
  }
}

/**
 * Wakes one of at most `threads` sleepers for each of `units` of work, any of which any of them can take. A thread that
 * wakes and finds nothing has taken the lock from the threads that work, once for each file and sleeper if all are woken.
 */
export function notifyForWork(sleepers: Condition, units: usize, threads: usize): void {
  "use inline";
  if (units >= threads) {
    sleepers.notifyAll();
    return;
  }
  sleepers.notifyMany(units);
}

class FileLoader implements Value {
  constructor(
    public session: Pinned<Session>,
    readonly run: Pinned<Run> | null,
    readonly host: DynHost,
    readonly resolver: Pinned<Resolver>,
    readonly options: Pinned<Options>,
    readonly atoms: Pinned<Interner>,
    readonly build: Pinned<CodeLoadContext> | null,
    readonly prefetch: Prefetch,
    /** `Some` during the code walk: whether the walk has the file. */
    readonly isCodeFile: ((a: Bytes) => boolean) | null,
  ) {}

  /** Resolves the next few of `job.names`. Returns false if none is left. */
  resolveSome(this: Pinned<FileLoader>, job: Pinned<NamesToResolve>): boolean {
    let from: usize = job.nextAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(job.nextAt, 0, from, from + AT_A_TIME);
      isDone = old === from;
      from = old;
    }
    const names: Lasting<[SemaAtom, ResolutionMode][]> = from <= job.names.length ? subarray(job.names.room, from, job.names.length) : [];
    const [resolver, importer] = this.resolver.redirectForResolution(job.path);
    const count = Math.min(names.length, AT_A_TIME);
    for (let i = 0; i < count; i++) {
      const [name, mode] = names[i];
      const name2 = this.atoms.bytes(name);
      if (name2.length !== 0) resolver.resolveModuleName(name2, importer, mode);
    }
    return names.length !== 0;
  }

  /** With `once`, returns true after reading or processing one batch, or after one wait. */
  load(this: Pinned<FileLoader>, steps: LoadSteps, once: boolean): boolean {
    const threads = this.host.threads();
    if (threads < 2) return this.loadFiles(steps, once);
    const inParallel = (count: usize, work: (a: usize) => void): void => {
      this.prefetch.inParallel(count, work, threads);
    };
    return lendHelpers(inParallel, () => this.loadFiles(steps, once));
  }

  loadFiles(this: Pinned<FileLoader>, steps: LoadSteps, once: boolean): boolean {
    const { session, run, host, resolver, options, atoms, build, prefetch, isCodeFile } = this;
    // Not shared if each copy is in the program, or if the log shows what each copy refers to.
    const sharesParses = !options.retainsDuplicatePackages && !options.traceResolution;
    const reads = loadStepsReads(steps);
    const processes = loadStepsProcesses(steps);
    const { state: shared, hasWork, hasToRead, hasLoaded } = prefetch;
    // A thread that only reads allocates nothing for the session, so it gets no arena.
    let arena: true | null = null;
    let state = shared.lock();
    let stateLives = true;
    try {
      let isFirst: boolean = true;
      for (;;) {
        if (once) {
          const old = isFirst;
          isFirst = false;
          if (!old) return true;
        }
        if (processes && state.unsynchronizedValue.sharedSteps.length > 0) {
          const step = state.unsynchronizedValue.sharedSteps.room[0];
          stateLives = false;
          state.drop();
          step.help();
          const next = shared.lock();
          if (stateLives) state.drop();
          state = next;
          stateLives = true;
          state.unsynchronizedValue.sharedSteps.retain(it => it !== step);
        } else if (processes && state.unsynchronizedValue.toResolve.length > 0) {
          const job = state.unsynchronizedValue.toResolve.room[state.unsynchronizedValue.toResolve.length - 1];
          stateLives = false;
          state.drop();
          const isAnyLeft = this.resolveSome(job);
          const next = shared.lock();
          if (stateLives) state.drop();
          state = next;
          stateLives = true;
          if (!isAnyLeft) state.unsynchronizedValue.toResolve.retain(it => it !== job);
        } else if (
          reads &&
          state.unsynchronizedValue.toRead.all.length !== state.unsynchronizedValue.toRead.head &&
          state.unsynchronizedValue.ready.length <= AHEAD
        ) {
          // A library is decompressed, which takes as long as reading many files.
          let iterator: IterIter<ToLoad> = new IterIter<ToLoad>(
            state.unsynchronizedValue.toRead.all.all(),
            state.unsynchronizedValue.toRead.head,
          );
          let count = 0;
          let count2 = 0;
          while (count2 < RUN) {
            iterator = iterator.withAt(iterator.at + 1);
            const at = iterator.at - 1;
            if (at >= iterator.all.length) break;
            count2++;
            if (iterator.all[at].isLib) break;
            count++;
          }
          const count3 = Math.max(count, 1);
          let drain = state.unsynchronizedValue.toRead.drain([count3, count3]);
          const some = pinned(new Vec<ToLoad>());
          for (;;) {
            const left = drain.first;
            if (left.length > 0) drain = drain.withFirst(subarray(left, 1));
            if (left.length === 0) break;
            some.push(left[0]);
          }
          state.unsynchronizedValue.inProgress += count3;
          stateLives = false;
          state.drop();
          for (const file of some.all()) {
            if (isCodeFile !== null) {
              // The walk may still find it as code, and a parse that copies of a package share can't be taken back.
              const mayBecomeCode = file.package_ !== null && !isDeclarationFileName(file.path);
              const stamp = mayBecomeCode || isCodeFile(file.path) ? null : host.fileStamp(file.path);
              if (stamp === null) {
                using state = shared.lock();
                state.unsynchronizedValue.skippedEarly.push(file);
                state.unsynchronizedValue.inProgress--;
                continue;
              }
              const isPart = isReadInPart(host, build !== null, file.path);
              const text = readTypesFile(host, isPart, file.path);
              const state = shared.lock();
              let state2Lives = true;
              try {
                state.unsynchronizedValue.readEarly.push([file, stamp]);
                state.unsynchronizedValue.ready.push([file, text]);
                state2Lives = false;
                state.drop();
                hasWork.notifyOne();
                continue;
              } finally {
                if (state2Lives) state.drop();
              }
            }
            const isInRun =
              isPrepared(host, atoms, file.path, file.isLib) || (file.package_ === null && run !== null && run.has(file.path));
            const isPart = isReadInPart(host, build !== null, file.path);
            const text = !isInRun ? readTypesFile(host, isPart, file.path) : null;
            {
              using made = shared.lock();
              made.unsynchronizedValue.ready.push([file, text]);
            }
            hasWork.notifyOne();
          }
          const next = shared.lock();
          if (stateLives) state.drop();
          state = next;
          stateLives = true;
          if (isCodeFile !== null && state.unsynchronizedValue.inProgress === 0) prefetch.wakeAll();
        } else {
          done4: {
            if (processes) {
              const toLoad = state.unsynchronizedValue.ready.length > 0 ? state.unsynchronizedValue.ready.pop() : null;
              if (toLoad !== null) {
                const [file, text] = toLoad;
                if (state.unsynchronizedValue.ready.length === AHEAD) hasToRead.notifyAll();
                const { path, isLib } = file;
                const package_ = file.package_;
                let parsed: [Parse, boolean, Bytes] | null;
                if (package_ === null) {
                  parsed = null;
                } else {
                  if (
                    package_ !== null &&
                    state.unsynchronizedValue.slots.room[package_] !== null &&
                    state.unsynchronizedValue.slots.room[package_]!.kind === ParseSlotKind.InProgress
                  ) {
                    const waiting = getValueOfParseSlot(state.unsynchronizedValue.slots.room[package_]!);
                    waiting.push([file, text]);
                    continue;
                  }
                  if (
                    package_ !== null &&
                    state.unsynchronizedValue.slots.room[package_] !== null &&
                    state.unsynchronizedValue.slots.room[package_]!.kind === ParseSlotKind.Done
                  ) {
                    const parse = getParseOfParseSlot(state.unsynchronizedValue.slots.room[package_]!);
                    const specifiesEsm = getSpecifiesEsmOfParseSlot(state.unsynchronizedValue.slots.room[package_]!);
                    const path = getPathOfParseSlot(state.unsynchronizedValue.slots.room[package_]!);
                    parsed = [parse, specifiesEsm, path];
                  } else {
                    if (!(package_ !== null && state.unsynchronizedValue.slots.room[package_] === null)) unreachable();
                    state.unsynchronizedValue.slots.room[package_] = {
                      kind: ParseSlotKind.InProgress,
                      value: new Vec<[ToLoad, Cow<Bytes, Pinned<Buf>> | null]>(),
                    } as ParseSlot | null;
                    parsed = null;
                  }
                }
                stateLives = false;
                state.drop();
                if (arena === null) {
                  arena = true;
                }
                const resolveAhead = (names: Lasting<[SemaAtom, ResolutionMode, boolean][]>): void => {
                  if (names.length < MANY) return;
                  const all = pinned(new Vec<[u32, ResolutionMode]>());
                  all.reserve(names.length);
                  for (const name of names) all.push([name[0], name[1]]);
                  const job = pinned(new NamesToResolve(path, all.moved(), 0));
                  {
                    using made = shared.lock();
                    made.unsynchronizedValue.toResolve.push(job);
                  }
                  hasWork.notifyAll();
                  while (this.resolveSome(job)) {}
                  using made = shared.lock();
                  made.unsynchronizedValue.toResolve.retain(it => it !== job);
                };
                const specifiesEsm = package_ !== null && Files.specifiesEsm(resolver, options, path, isLib);
                let parsedNow: ParseSlot | null = null;
                let loaded: Pinned<Loaded>;
                done5: {
                  if (package_ !== null && parsed !== null) {
                    const [parse, parsedSpecifiesEsm, parsedPath] = parsed;
                    const holds =
                      parsedSpecifiesEsm === specifiesEsm &&
                      isSame(cowDeref_U8s(parse.hir.text), text !== null ? cowDeref_U8s(text) : NOTHING) &&
                      isSame(getBaseFileName(parsedPath), getBaseFileName(path));
                    if (holds) {
                      // A package file's text is always `Some`, because it has been read.
                      const loaded2 = pinned(
                        Files.loadParsed(
                          host,
                          resolver,
                          options,
                          atoms,
                          path,
                          isLib,
                          specifiesEsm,
                          new ThrownParse(parse),
                          [build, null],
                          resolveAhead,
                        ),
                      );
                      loaded2.parse = package_ as u32 | null;
                      loaded = loaded2;
                      break done5;
                    }
                  }
                  if (package_ !== null && parsed === null) {
                    const text2 = text ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
                    let parse: Parse;
                    if (run !== null && run.hasFile(host, path)) {
                      const key = pinned(
                        new ParseKey(
                          options.forParsing(),
                          host.scriptKind(path),
                          isLib,
                          specifiesEsm,
                          host.origin(path),
                          /* isPart */ false,
                        ),
                      );
                      const runParse = run.parse(host, path, key, text2);
                      parse = new Parse(fileInShare(runParse.hir, session), runParse.bound.share(), true);
                    } else {
                      const [hir, bound]: [Pinned<FileInInArena>, Pinned<BoundInInArena>] = Files.parseAndBind(
                        host,
                        options.forParsing(),
                        atoms,
                        path,
                        isLib,
                        specifiesEsm,
                        text2,
                        BindTime.Now,
                      );
                      parse = new Parse(hir, bound, false);
                    }
                    const loaded2 = pinned(
                      Files.loadParsed(
                        host,
                        resolver,
                        options,
                        atoms,
                        path,
                        isLib,
                        specifiesEsm,
                        new ThrownParse(parse),
                        [build, null],
                        resolveAhead,
                      ),
                    );
                    loaded2.parse = package_ as u32 | null;
                    parsedNow = { kind: ParseSlotKind.Done, parse, specifiesEsm, path } as ParseSlot | null;
                    loaded = loaded2;
                  } else {
                    loaded = Files.loadOne(session, run, host, resolver, options, atoms, path, isLib, text, build, resolveAhead);
                  }
                }
                // The sub tasks that don't depend on a file's depth in packages: all references, and these imports.
                const end = loaded.imports.length;
                const predicted = pinned(new Vec<usize>(256));
                for (let item = 0; item < end; item++) {
                  const it = loaded.imports.room[item];
                  if (!(
                    it.shouldAddFile &&
                    it.unsupportedExtension === null &&
                    !(contains(it.path, letters("/node_modules/")) && isJavascriptFile(host, it.path))
                  ))
                    continue;
                  predicted.push(item);
                }
                const references = loaded.references.all();
                const found = references.length + predicted.length;
                const numbers = pinned(roomy<u32>(found));
                const next = shared.lock();
                const old = state;
                if (stateLives) old.drop();
                state = next;
                stateLives = true;
                const before = state.unsynchronizedValue.toRead.all.length - state.unsynchronizedValue.toRead.head;
                for (let i = 0; i < found; i++) {
                  const imported = i >= references.length ? loaded.imports.room[predicted.room[i - references.length]] : null;
                  const path = imported !== null ? imported.path : references[i][0];
                  const isLib = imported === null && references[i][1];
                  const packageId = imported !== null ? imported.packageId : references[i][3];
                  const unsynchronizedValue = state.unsynchronizedValue;
                  const next = unsynchronizedValue.seen.rows.keys.length >>> 0;
                  const entry = unsynchronizedValue.seen.entry(path);
                  let x: Aim<u32>;
                  if (entry.kind === HashMapEntryKind.Occupied) {
                    const it = entry.value;
                    const at = it.at;
                    x = oneOf<u32>(it.rows.values.room, at);
                  } else {
                    const it = entry.value;
                    const at = it.rows.add(it.hash, it.key, next);
                    x = oneOf<u32>(it.rows.values.room, at);
                  }
                  const number = aimed<u32>(x);
                  numbers.push(number);
                  if (number === next) {
                    const sharesParse = sharesParses && (build === null || isDeclarationFileName(path));
                    let package_: u32 | null;
                    if (packageId !== null && sharesParse) {
                      const new_ = unsynchronizedValue.slots.length;
                      const slot = unsynchronizedValue.byPackageId.getOrInsert(packageId.toBytes(), new_);
                      if (slot === new_) unsynchronizedValue.slots.push(null);
                      package_ = slot;
                    } else {
                      package_ = null;
                    }
                    unsynchronizedValue.toRead.all.push(new ToLoad(path, isLib, package_));
                  }
                }
                const importNumbers = pinned(numbers.splitOff(loaded.references.length));
                loaded.referenceNumbers.become(numbers);
                const predictedAll = predicted.all();
                const importNumbersAll = importNumbers.all();
                const count = Math.min(predictedAll.length, importNumbersAll.length);
                for (let i = 0; i < count; i++) {
                  const at = predictedAll[i];
                  const number = importNumbersAll[i];
                  loaded.imports.room[at].number = number;
                }
                const foundToRead = state.unsynchronizedValue.toRead.all.length - state.unsynchronizedValue.toRead.head - before;
                let madeReady: usize = 0;
                if (package_ !== null && parsedNow !== null) {
                  const old = state.unsynchronizedValue.slots.room[package_];
                  state.unsynchronizedValue.slots.room[package_] = parsedNow as ParseSlot | null;
                  if (old !== null && old.kind === ParseSlotKind.InProgress) {
                    const waiting = old.value;
                    madeReady = waiting.length;
                    state.unsynchronizedValue.ready.add(waiting.all());
                  }
                }
                state.unsynchronizedValue.done.insert(path, loaded);
                state.unsynchronizedValue.inProgress--;
                if (isSame(state.unsynchronizedValue.awaited.bytes(), path) || state.unsynchronizedValue.isDone()) hasLoaded.notifyAll();
                if (foundToRead > 0 || (state.unsynchronizedValue.inProgress as usize) === 0) hasToRead.notifyAll();
                if (state.unsynchronizedValue.isDone()) {
                  hasWork.notifyAll();
                } else {
                  const runsToRead = reads ? divCeil(foundToRead, RUN) : 0;
                  // This thread goes on with one of them, unless it returns now.
                  const takenHere = bitOf(!once);
                  const forOthers = Math.max(runsToRead + madeReady - takenHere, 0);
                  notifyForWork(hasWork, forOthers, host.threads());
                }
                break done4;
              }
            }
            if (state.unsynchronizedValue.isDone()) {
              hasWork.notifyAll();
              hasToRead.notifyAll();
              return false;
            }
            if (state.unsynchronizedValue.isPaused) return true;
            if (processes) hasWork.waitGuarded(state);
            else hasToRead.waitGuarded(state);
          }
        }
      }
    } finally {
      if (stateLives) state.drop();
    }
  }
}

const AT_A_TIME: usize = 32;

const RUN: usize = 16;

/** Contents that have been read occupy memory until they are processed. */
const AHEAD: usize = 0x100;

const MANY: usize = 0x100;

/** `rootTasks`, except for what the code walk adds. */
class RootFiles implements Value {
  constructor(
    readonly roots: Lasting<Pinned<Buf>[]>,
    /** `roots`, if this load listed them. */
    readonly listedRoots: Lasting<Pinned<Buf>[]> | null,
    readonly starts: Inline<Pinned<Vec<FileId>>>,
    readonly libsEnd: usize,
    readonly rootsEnd: usize,
    readonly rootOfStart: Inline<Pinned<Vec<u32>>>,
    readonly missingRoots: Inline<Pinned<Vec<Bytes>>>,
    readonly withoutFile: Inline<Pinned<Vec<[Pinned<Visit>, Pinned<Problem>]>>>,
    readonly automaticTask: FileId | null,
    readonly automaticTracer: Pinned<Records<DiagAndArgs>> | null,
    readonly automatic: Inline<Pinned<Vec<SubTask>>>,
    readonly seeds: Inline<Pinned<Vec<[Bytes, boolean]>>>,
  ) {}
}

/** A file that `Files.load` has found. */
export class FoundFile implements Value {
  constructor(
    readonly path: Inline<Pinned<Path>>,
    public isLib: boolean,
    /** `parseTaskData.packageId`, of `first`, as an index into `Found.retainedCopies`. */
    public package_: u32 | null,
    /** `taskDataByPath`: the first task for the file, under any spelling of its name. */
    public first: FileId,
    /** The task that loads it reads it. Otherwise it's only read if `collectFiles` needs it. */
    public isRead: boolean,
    /** `Loaded.parse`, until `collectFiles` has given the module its `hir` and `bound`. */
    public parse: u32 | null,
    /** `parseTask.loaded`, of `first`: a task for the file has run that wasn't elided. */
    public isLoaded: boolean,
    /** `seen` of `collectFiles`, of `first`: the task it reached first, whose spelling becomes the file's name. */
    public named: FileId | null,
  ) {}

  moved(): FoundFile {
    return new FoundFile(this.path.copy(), this.isLib, this.package_, this.first, this.isRead, this.parse, this.isLoaded, this.named);
  }

  become(this: Pinned<FoundFile>, other: FoundFile): void {
    this.path.become(other.path);
    this.isLib = other.isLib;
    this.package_ = other.package_;
    this.first = other.first;
    this.isRead = other.isRead;
    this.parse = other.parse;
    this.isLoaded = other.isLoaded;
    this.named = other.named;
  }
}

/** One of `parseTask.subTasks`, or of `rootTasks`. */
export class SubTask implements Value {
  constructor(
    readonly file: FileId,
    /** `increaseDepth` */
    readonly increasesDepth: boolean,
    /** `elideOnDepth` */
    readonly isElidedOnDepth: boolean,
    /** `packageId`: `Found.packageOfTask`. */
    readonly package_: u32 | null,
  ) {}
}

class FileNumbers implements Value {
  constructor(
    readonly byPath: Inline<Pinned<ByPath>>,
    readonly byName: Inline<Pinned<HashMapHashMap<Bytes, FileId, typeof OfBytes4>>>,
  ) {}

  add(
    this: Pinned<FileNumbers>,
    path: Bytes,
    isLib: boolean,
    modules: Pinned<Vec<Pinned<ModuleWithTrees> | null>>,
    depths: Pinned<Vec<u32>>,
    found: Pinned<Found>,
  ): FileId {
    const isCaseSensitive = this.byPath.isCaseSensitive;
    const known: FileId | null = isCaseSensitive ? this.byPath.files.get_2(path) : this.byName.get(path);
    if (known !== null) return known;
    const path2 = sliceIn_U8(path);
    const internedPath = pinned(filePath(path2, isCaseSensitive));
    const id = modules.length;
    const entry = this.byPath.files.entry(internedPath.text);
    let fileId: Aim<FileId>;
    if (entry.kind === HashbrownMapEntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      fileId = oneOf<u32>(it.map.values.room, at);
    } else {
      const it = entry.value;
      const at = it.map.add(it.hash, it.key, id);
      fileId = oneOf<u32>(it.map.values.room, at);
    }
    const first = aimed<u32>(fileId);
    modules.push(null);
    depths.push(0xffffffff);
    if (!isCaseSensitive) this.byName.insert(path2, id);
    found.files.push(
      new FoundFile(
        internedPath.copy(),
        isLib,
        /* package_ */ null,
        first,
        /* isRead */ first === id,
        /* parse */ null,
        /* isLoaded */ false,
        /* named */ null,
      ),
    );
    return id;
  }

  forgetAll(this: Pinned<FileNumbers>): void {
    this.byPath.files.clear();
    this.byName.clear();
  }
}

/** The bookkeeping of `Files.load` about the files it has found, besides the files themselves. */
export class Found implements Value {
  constructor(
    /** By `FileId`. */
    readonly files: Inline<Pinned<Records<FoundFile>>>,
    /** The index in `retainedCopies` for a `PackageId`. */
    readonly byPackageId: Inline<Pinned<HashMapHashMap<Pinned<Buf>, u32, typeof OfBuf>>>,
    /** `packageIdToSourceFile`: the copy of a package file that `collectFiles` reached first. */
    readonly retainedCopies: Inline<Pinned<Vec<FileId | null>>>,
  ) {}

  static default(): Found {
    "use inline";
    return new Found(new Records<FoundFile>(), HashMapHashMap.default2(OfBuf), new Vec<u32 | null>());
  }

  /**
   * `packageId` of a task for `file`, as an index into `retainedCopies`. Also `null` if the file already
   * has an id, which it keeps.
   */
  packageOfTask(this: Pinned<Found>, file: FileId, packageId: PackageId | null): u32 | null {
    const data = this.files.room[file].first;
    if (!(packageId !== null && this.files.room[data].package_ === null)) return null;
    const { version, peerDependencies: peers } = packageId;
    const key = pinned(concat(packageId.name, letters("@"), version, peers, letters("/"), packageId.subModuleName));
    const new_ = this.retainedCopies.length;
    const index = this.byPackageId.getOrInsert(key, new_);
    if (index === new_) this.retainedCopies.push(null);
    return index;
  }
}

/**
 * `packageJsonInfoCache`, as far as `traceResolution` exposes it: a repeated lookup of a
 * `package.json` is logged as a cache hit. The cache fills in the order the tasks run, which isn't
 * the order `collectFiles` logs in.
 */
class PackageJsonInfoCache implements Value {
  constructor(
    /** By `tspath.Path`. */
    readonly cached: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    /** The directories that `GetPackageScopeForPath` has started from or walked through. */
    readonly withScope: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
  ) {}

  static default(): PackageJsonInfoCache {
    "use inline";
    return new PackageJsonInfoCache(HashSet.default2(OfBuf), HashSet.default2(OfBuf));
  }

  /**
   * `loadSourceFileMetaData`: looks for the scope of a file before anything in the file is
   * resolved, and logs nothing.
   */
  loadSourceFileMetaData(this: Pinned<PackageJsonInfoCache>, host: DynHost, fileName: Bytes): void {
    const iterator = pinned(ancestors(parentDirectory(fileName)));
    for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
      if (!this.withScope.insert(Buf.of(dir))) break;
      const packageJson = pinned(inside(dir, letters("package.json")));
      const path = toPath(packageJson.bytes(), host.isCaseSensitive());
      const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
      this.cached.insert(buf);
      if (host.isFile(packageJson.bytes())) break;
    }
  }

  /** `getPackageJsonInfo` for each lookup in `traces`, where all of them are logged as cache hits. */
  getPackageJsonInfos(this: Pinned<PackageJsonInfoCache>, host: DynHost, traces: Lasting<DiagAndArgs[]>): void {
    for (const trace of traces) {
      let first: u32;
      if (trace.code === 6239) first = 6099;
      else if (trace.code === 6240) first = 6096;
      else continue;
      // A candidate in a type root isn't normalized.
      const normalized = pinned(join(letters("/"), trace.args.room[0].bytes()));
      const path = toPath(normalized.bytes(), host.isCaseSensitive());
      const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
      if (this.cached.insert(buf)) trace.code = first;
    }
  }
}

/** `typeOnlyDeclaration` */
export const enum TypeOnlyDeclarationKind {
  /** The alias, the file, and the alias's declaration in that file. */
  Alias,
  /** The `export type *` through which a name is exported. */
  ExportStar,
}
export type TypeOnlyDeclaration =
  | { readonly kind: TypeOnlyDeclarationKind.Alias; readonly first: Sym; readonly second: FileId; readonly third: Decl }
  | { readonly kind: TypeOnlyDeclarationKind.ExportStar; readonly first: FileId; readonly second: StmtId };

export function typeOnlyDeclarationFile(self: TypeOnlyDeclaration): FileId {
  "use inline";
  const file =
    self.kind === TypeOnlyDeclarationKind.Alias
      ? self.second
      : self.kind === TypeOnlyDeclarationKind.ExportStar
        ? self.first
        : unreachable();
  return file;
}

/** `NodeKindIs(typeOnlyDeclaration, KindExportSpecifier, KindExportDeclaration, KindNamespaceExport)` */
export function typeOnlyDeclarationIsExport(self: TypeOnlyDeclaration): boolean {
  "use inline";
  return !(
    self.kind === TypeOnlyDeclarationKind.Alias &&
    (self.third.kind === DeclKind.ImportDefault ||
      self.third.kind === DeclKind.ImportNamespace ||
      self.third.kind === DeclKind.ImportSpec ||
      self.third.kind === DeclKind.ImportEquals)
  );
}

/**
 * A `mergeSymbol(target, source)` call for two symbols that exclude each other, with a snapshot of what it reads from
 * them. It reports immediately, and later merges add flags and declarations to either symbol.
 */
export class RejectedMerge implements Value {
  constructor(
    readonly target: Sym,
    readonly source: Sym,
    readonly targetFlags: SymFlags,
    readonly sourceFlags: SymFlags,
    /** `target.Declarations`, as `Files.parts`. */
    readonly targetParts: Lasting<Sym[]>,
    readonly sourceParts: Lasting<Sym[]>,
  ) {}
}

/** `AliasSymbolLinks` */
export class AliasSymbolLinks implements Value {
  constructor(
    /**
     * `getMergedSymbol` of the result of `getTargetOfAliasDeclaration`, which may itself be an
     * alias. `Checker.resolveAlias` continues from it to the value: `getTypeOfAlias` has the
     * symbol of the table, and `resolveAnonymousTypeMembers` reads the merged symbol of that.
     * Not merged in links from the symbol merge (`Files.resolvedAtMerge`).
     */
    readonly immediateTarget: Sym | null,
    /**
     * `aliasTarget`. `null`: `unknownSymbol`. For `import { a }` and `export { a } from` it's the
     * symbol as stored in the module's table (`Resolve.moduleExportInTable`).
     * `resolveQualifiedName` reads that symbol's exports and `getDeclaredTypeOfSymbol` its
     * declarations. After another alias it's a merged symbol (`resolveIndirectionAlias`).
     */
    readonly aliasTarget: Sym | null,
    readonly typeOnlyDeclaration: TypeOnlyDeclaration | null,
    /** `resolveAlias` reports 2303 at the declaration of the alias. */
    readonly isCircular: boolean,
    /**
     * The stack ran out while the alias was in progress, where Go's would grow. It's marked `isCircular`, which it
     * may be, and its file is reported as not fully checked instead of 2303.
     */
    readonly ranOutOfStack: boolean,
  ) {}

  withTypeOnlyDeclaration(value: TypeOnlyDeclaration | null): AliasSymbolLinks {
    "use inline";
    return new AliasSymbolLinks(
      this.immediateTarget,
      this.aliasTarget,
      /* typeOnlyDeclaration */ value,
      this.isCircular,
      this.ranOutOfStack,
    );
  }

  withImmediateTarget(value: Sym | null): AliasSymbolLinks {
    "use inline";
    return new AliasSymbolLinks(
      /* immediateTarget */ value,
      this.aliasTarget,
      this.typeOnlyDeclaration,
      this.isCircular,
      this.ranOutOfStack,
    );
  }

  withAliasTarget(value: Sym | null): AliasSymbolLinks {
    "use inline";
    return new AliasSymbolLinks(
      this.immediateTarget,
      /* aliasTarget */ value,
      this.typeOnlyDeclaration,
      this.isCircular,
      this.ranOutOfStack,
    );
  }

  withRanOutOfStack(value: boolean): AliasSymbolLinks {
    "use inline";
    return new AliasSymbolLinks(
      this.immediateTarget,
      this.aliasTarget,
      this.typeOnlyDeclaration,
      this.isCircular,
      /* ranOutOfStack */ value,
    );
  }

  withIsCircular(value: boolean): AliasSymbolLinks {
    "use inline";
    return new AliasSymbolLinks(
      this.immediateTarget,
      this.aliasTarget,
      this.typeOnlyDeclaration,
      /* isCircular */ value,
      this.ranOutOfStack,
    );
  }

  clone(): AliasSymbolLinks {
    return this;
  }

  static default(): AliasSymbolLinks {
    return new AliasSymbolLinks(
      /* immediateTarget */ null,
      /* aliasTarget */ null,
      /* typeOnlyDeclaration */ null,
      /* isCircular */ false,
      /* ranOutOfStack */ false,
    );
  }
}

/**
 * A run of `getResolvedSymbol` that finds nothing, for the first identifier of an expression that
 * `getTargetOfAliasLikeExpression` checks. Each run reports, with the spelling suggestion it finds.
 */
export class FailedLookup implements Value {
  constructor(
    readonly file: FileId,
    readonly identifier: ExprId,
    /** The aliases for which `tryResolveAlias` returns nil during the run. */
    readonly aliasesInProgress: Lasting<Sym[]>,
  ) {}
}

/** The links of `module` if they are final, and no query of this resolver is in progress in them. */
function publishedModuleLinks(self: Files, module: Sym): Pinned<ModuleSymbolLinks> | null {
  return null;
}

/**
 * `getSymbol`: true if `sym`, found under a name, matches the requested `meaning`. An alias
 * has the combined meanings of itself and of every symbol on the chain to its target.
 */
function means(self: Pinned<AliasResolver>, sym: Sym, meaning: SymFlags): boolean {
  "use inline";
  const known = self.files.hasMeaningByOwnFlags(sym, meaning);
  if (known !== null) return known;
  return aliasMeans(self, sym, meaning);
}

/**
 * `getSymbol`: true if `sym`, found under a name, matches the requested `meaning`. An alias
 * has the combined meanings of itself and of every symbol on the chain to its target.
 */
function means_ProgramLinked(self: Files, sym: Sym, meaning: SymFlags): boolean {
  "use inline";
  const known = self.hasMeaningByOwnFlags(sym, meaning);
  if (known !== null) return known;
  return aliasMeans_ProgramLinked(self, sym, meaning);
}

function aliasMeans(self: Pinned<AliasResolver>, sym: Sym, meaning: SymFlags): boolean {
  "use inline";
  return (self.symbolFlags(sym) & meaning) !== 0 || ((meaning & SYM_FLAGS_VALUE) !== 0 && mayBePropertyOfExportEquals(self, sym));
}

function aliasMeans_ProgramLinked(self: Files, sym: Sym, meaning: SymFlags): boolean {
  return (
    (symbolFlags(self, sym) & meaning) !== 0 || ((meaning & SYM_FLAGS_VALUE) !== 0 && mayBePropertyOfExportEquals_ProgramLinked(self, sym))
  );
}

/**
 * `getSymbolFlags`: the combined flags of `sym` and of every symbol on the chain to its
 * target. All flags if it can't be resolved.
 */
function symbolFlags(self: Files, sym: Sym): SymFlags {
  "use inline";
  const stored = self.storedSymbolFlags(sym);
  if (stored !== null) return stored;
  return self.symbolFlagsOfAlias(sym);
}

/** `getSymbolFlagsEx` */
function symbolFlagsEx(
  self: Pinned<AliasResolver>,
  symbol: Sym,
  excludeTypeOnlyMeanings: boolean,
  excludeLocalMeanings: boolean,
): SymFlags {
  let ownFlags: SymFlags = self.files.flags(symbol);
  let flags: SymFlags = excludeLocalMeanings ? 0 : ownFlags;
  const seenSymbols = pinned(new Vec<Sym>(64));
  while ((ownFlags & SYM_FLAGS_ALIAS) !== 0) {
    const links = self.aliasLinks(symbol);
    if (excludeTypeOnlyMeanings && links.typeOnlyDeclaration !== null) break;
    const target = links.aliasTarget;
    if (target === null) return 0x7fffffff;
    const target2 = self.files.exportSymbolOfValueSymbolIfExported(target);
    const targetFlags = self.files.flags(target2);
    if ((targetFlags & SYM_FLAGS_ALIAS) !== 0) {
      if (target2.equals(symbol) || seenSymbols.all().some(other => other.equals(target2))) break;
      if (seenSymbols.length === 0) seenSymbols.push(symbol);
      seenSymbols.push(target2);
    }
    flags = (flags | targetFlags) >>> 0;
    symbol = target2;
    ownFlags = targetFlags;
  }
  return flags;
}

/** `getSymbolFlagsEx` */
function symbolFlagsEx_ProgramLinked(self: Files, symbol: Sym, excludeTypeOnlyMeanings: boolean, excludeLocalMeanings: boolean): SymFlags {
  let ownFlags: SymFlags = self.flags(symbol);
  let flags: SymFlags = excludeLocalMeanings ? 0 : ownFlags;
  const seenSymbols = pinned(new Vec<Sym>(64));
  while ((ownFlags & SYM_FLAGS_ALIAS) !== 0) {
    const links = self.aliasLinksSym(symbol);
    if (excludeTypeOnlyMeanings && links.typeOnlyDeclaration !== null) break;
    const target = links.aliasTarget;
    if (target === null) return 0x7fffffff;
    const target2 = self.exportSymbolOfValueSymbolIfExported(target);
    const targetFlags = self.flags(target2);
    if ((targetFlags & SYM_FLAGS_ALIAS) !== 0) {
      if (target2.equals(symbol) || seenSymbols.all().some(other => other.equals(target2))) break;
      if (seenSymbols.length === 0) seenSymbols.push(symbol);
      seenSymbols.push(target2);
    }
    flags = (flags | targetFlags) >>> 0;
    symbol = target2;
    ownFlags = targetFlags;
  }
  return flags;
}

/**
 * `getExternalModuleMember`: a name imported from `export = value` may be a property of the
 * value, which only the type of the value determines. Returns true if `sym`, or an alias on
 * the chain to its target, is such an import.
 */
function mayBePropertyOfExportEquals(self: Pinned<AliasResolver>, sym: Sym): boolean {
  for (let i = 0; i < 32; i++) {
    if ((self.files.flags(sym) & SYM_FLAGS_ALIAS) === 0) return false;
    if (isNamedImportFromExportEquals(self, sym)) return true;
    const next = aliasTarget(self, sym);
    if (next !== null && !next.equals(sym)) sym = next;
    else return false;
  }
  return false;
}

/**
 * `getExternalModuleMember`: a name imported from `export = value` may be a property of the
 * value, which only the type of the value determines. Returns true if `sym`, or an alias on
 * the chain to its target, is such an import.
 */
function mayBePropertyOfExportEquals_ProgramLinked(self: Files, sym: Sym): boolean {
  for (let i = 0; i < 32; i++) {
    if ((self.flags(sym) & SYM_FLAGS_ALIAS) === 0) return false;
    if (isNamedImportFromExportEquals_ProgramLinked(self, sym)) return true;
    const next = aliasTarget(self, sym);
    if (next !== null && !next.equals(sym)) sym = next;
    else return false;
  }
  return false;
}

/**
 * True if `getTargetOfAliasDeclaration` of `sym` goes through `getExternalModuleMember` for a module that has
 * `export =`, and `symbolFromVariable` may be a symbol that isn't in the tables.
 */
function isNamedImportFromExportEquals(self: Pinned<AliasResolver>, sym: Sym): boolean {
  const module = self.files.exportEqualsModuleOfNamedImport(sym);
  if (module === null) return false;
  // The properties of a namespace, a function, a class or an enum are its exports,
  // which are in the tables.
  const onlyTheTypeTells = SYM_FLAGS_VARIABLE | SYM_FLAGS_PROPERTY | SYM_FLAGS_ALIAS;
  return (self.files.flags(moduleValue(self, module)) & onlyTheTypeTells) !== 0;
}

/**
 * True if `getTargetOfAliasDeclaration` of `sym` goes through `getExternalModuleMember` for a module that has
 * `export =`, and `symbolFromVariable` may be a symbol that isn't in the tables.
 */
function isNamedImportFromExportEquals_ProgramLinked(self: Files, sym: Sym): boolean {
  const module = self.exportEqualsModuleOfNamedImport(sym);
  if (module === null) return false;
  // The properties of a namespace, a function, a class or an enum are its exports,
  // which are in the tables.
  const onlyTheTypeTells = SYM_FLAGS_VARIABLE | SYM_FLAGS_PROPERTY | SYM_FLAGS_ALIAS;
  return (self.flags(moduleValue_ProgramLinked(self, module)) & onlyTheTypeTells) !== 0;
}

/**
 * `NameResolver.Resolve` without a `nameNotFoundMessage`: the symbol that `name` resolves to
 * in `scope` of `file`.
 */
function resolveName<Self>(
  self: Self,
  file: FileId,
  scope: ScopeId,
  name: SemaAtom,
  meaning: SymFlags,
  resolve: (
    self: Self,
    file: FileId,
    scope: ScopeId,
    name: SemaAtom,
    meaning: SymFlags,
    reportsErrors: boolean,
  ) => Sym | null | ThrownU32AndMemberId,
): Sym | null {
  const fileResolve = resolve(self, file, scope, name, meaning, false);
  if (fileResolve instanceof ThrownU32AndMemberId) return null;
  return fileResolve;
}

/**
 * `NameResolver.Resolve`. `reportsErrors`: `nameNotFoundMessage != nil`. `Err`: the error it
 * reports where it returns nil for a specific reason, which replaces the error for an
 * unresolved name, with `propertyWithInvalidInitializer` next to 2301 and 2844.
 */
function resolve(
  self: Pinned<AliasResolver>,
  file: FileId,
  scope: ScopeId,
  name: SemaAtom,
  meaning: SymFlags,
  reportsErrors: boolean,
): Sym | null | ThrownU32AndMemberId {
  const scope2 = self.files.bound(file).scopeToResolveFrom(scope, name);
  // `getSymbol`
  const lookup = (given: SymbolTable, tableEntry: Sym | null, meaning: SymFlags): Sym | null =>
    tableEntry !== null && means(self, tableEntry, meaning) ? tableEntry : null;
  const result = self.files.resolveInTables(file, scope2, name, meaning, reportsErrors, false, lookup);
  if (result instanceof ThrownU32AndMemberId) return result;
  return result;
}

/**
 * `NameResolver.Resolve`. `reportsErrors`: `nameNotFoundMessage != nil`. `Err`: the error it
 * reports where it returns nil for a specific reason, which replaces the error for an
 * unresolved name, with `propertyWithInvalidInitializer` next to 2301 and 2844.
 */
function resolve_ProgramLinked(
  self: Files,
  file: FileId,
  scope: ScopeId,
  name: SemaAtom,
  meaning: SymFlags,
  reportsErrors: boolean,
): Sym | null | ThrownU32AndMemberId {
  const scope2 = self.bound(file).scopeToResolveFrom(scope, name);
  // `getSymbol`
  const lookup = (given: SymbolTable, tableEntry: Sym | null, meaning: SymFlags): Sym | null =>
    tableEntry !== null && means_ProgramLinked(self, tableEntry, meaning) ? tableEntry : null;
  const result = self.resolveInTables(file, scope2, name, meaning, reportsErrors, false, lookup);
  if (result instanceof ThrownU32AndMemberId) return result;
  return result;
}

/** `module`, or the target of its `export =`. */
function moduleValue(self: Pinned<AliasResolver>, module: Sym): Sym {
  "use inline";
  // `resolveSymbolEx`
  const equals = self.files.export(module, export_equals);
  return self.files.canonical(equals !== null ? (resolveSymbol(self, equals) ?? equals) : module);
}

/** `module`, or the target of its `export =`. */
function moduleValue_ProgramLinked(self: Files, module: Sym): Sym {
  // `resolveSymbolEx`
  const equals = self.export(module, export_equals);
  return self.canonical(equals !== null ? (resolveSymbol_ProgramLinked(self, equals) ?? equals) : module);
}

/**
 * `canHaveSyntheticDefault`: the module, or the target of its `export =`, if it can have a
 * synthetic default.
 * `usage`: the syntax the specifier is emitted as at the use site
 * (`getEmitSyntaxForModuleSpecifierExpression`).
 */
function syntheticDefault<U extends UsageMode & UsageImporter>(self: Pinned<AliasResolver>, usage: U, module: Sym): Sym | null {
  const exporter = moduleValue(self, module);
  return self.files.syntheticDefaultWith<U>(usage, module, name => {
    const export2 = self.files.export(exporter, name) ?? self.files.export(module, name);
    if (export2 === null) return null;
    return self.files.hasSyntacticDefault(export2);
  });
}

/**
 * `canHaveSyntheticDefault`: the module, or the target of its `export =`, if it can have a
 * synthetic default.
 * `usage`: the syntax the specifier is emitted as at the use site
 * (`getEmitSyntaxForModuleSpecifierExpression`).
 */
function syntheticDefault2<U extends UsageMode & UsageImporter>(self: Files, usage: U, module: Sym): Sym | null {
  const exporter = moduleValue_ProgramLinked(self, module);
  return self.syntheticDefaultWith<U>(usage, module, name => {
    const export2 = self.export(exporter, name) ?? self.export(module, name);
    if (export2 === null) return null;
    return self.hasSyntacticDefault(export2);
  });
}

/** `getExportOfModule(symbol, "module.exports")` */
function moduleExportsExport(self: Pinned<AliasResolver>, symbol: Sym): Sym | null {
  if ((self.files.flags(symbol) & SYM_FLAGS_MODULE) === 0) return null;
  const name = self.files.moduleExportsName();
  if (name === null) return null;
  return moduleExport(self, symbol, name);
}

/** `getExportOfModule(symbol, "module.exports")` */
function moduleExportsExport_ProgramLinked(self: Files, symbol: Sym): Sym | null {
  if ((self.flags(symbol) & SYM_FLAGS_MODULE) === 0) return null;
  const name = self.moduleExportsName();
  if (name === null) return null;
  return moduleExport_ProgramLinked(self, symbol, name);
}

/**
 * `getTargetOfModuleDefault`: the target of `default` of `module` for an import or export
 * declaration in `file`. A synthetic default takes precedence over a declared one.
 */
function defaultOfModule(self: Pinned<AliasResolver>, file: FileId, module: Sym): Sym | null {
  // `resolveExportByName`: only the exports the module declares itself. With `export =` it's
  // a property of the value instead.
  if (self.files.isCommonjsImportOfEsmFile<FileId>(file, module) && self.files.export(module, export_equals) === null) {
    const name = self.files.moduleExportsName();
    if (name !== null) {
      const found = self.files.export(module, name);
      if (found !== null) return found;
    }
  }
  resolveExportByName(self, module, KNOWN_default);
  const synthesized = syntheticDefault<FileId>(self, file, module);
  if (synthesized !== null) return synthesized;
  // `hasDefaultOnly`. A JSON file itself always has a synthetic default.
  if (self.files.hir(module.file).kind !== FileKind.Json && self.files.isOnlyImportableAsDefault<FileId>(file, module))
    return self.files.externalModuleSymbol(module);
  // `resolveExportByName`: `moduleSymbol.Exports[name]`, not `getExportsOfModule`.
  if (self.files.export(module, export_equals) === null) return self.files.export(module, KNOWN_default);
  return moduleExport(self, module, KNOWN_default);
}

/**
 * `getSymbol(getExportsOfModule(module), name, ..)`, before the test of the meaning: once
 * symbols are merged, `getMergedSymbol` of the entry.
 */
function moduleExport(self: Pinned<AliasResolver>, module: Sym, name: SemaAtom): Sym | null {
  "use inline";
  const found = moduleExportInTable(self, module, name, moduleExportInTableWith);
  if (found === null) return null;
  return self.files.isMerged ? self.files.canonical(found) : found;
}

/**
 * `getSymbol(getExportsOfModule(module), name, ..)`, before the test of the meaning: once
 * symbols are merged, `getMergedSymbol` of the entry.
 */
function moduleExport_ProgramLinked(self: Files, module: Sym, name: SemaAtom): Sym | null {
  "use inline";
  const found = moduleExportInTable(self, module, name, moduleExportInTableWith_ProgramLinked);
  if (found === null) return null;
  return self.isMerged ? self.canonical(found) : found;
}

/**
 * `getExportsOfModule(module)[name]`. The entry isn't its own merged symbol if a module
 * augmentation has reached the declaration through a module that re-exports it: `mergeSymbol`
 * clones the target of the alias, and only the augmented module's table has the clone.
 */
function moduleExportInTable<Self>(
  self: Self,
  module: Sym,
  name: SemaAtom,
  moduleExportInTableWith: (self: Self, module: Sym, name: SemaAtom, hasExportEquals: boolean | null) => Sym | null,
): Sym | null {
  return moduleExportInTableWith(self, module, name, null);
}

function moduleExportInTableWith(self: Pinned<AliasResolver>, module: Sym, name: SemaAtom, hasExportEquals: boolean | null): Sym | null {
  const isResolvedAtMerge = self.files.recordsModuleLinks || self.files.modulesResolvedAtMerge.some(other => other.equals(module));
  // Without `export =`, the module's own exports are in the table unchanged, and without an
  // `export *` there are no others.
  if (!isResolvedAtMerge && !(hasExportEquals ?? self.files.export(module, export_equals) !== null)) {
    const found = self.files.exportInTable(module, name);
    if (found !== null) return found;
    if (name === KNOWN_default || !self.files.hasExportStars(module)) return null;
  }
  return withExportsOfModule<Sym | null>(self, module, links => links.exportInTable(name));
}

function moduleExportInTableWith_ProgramLinked(self: Files, module: Sym, name: SemaAtom, hasExportEquals: boolean | null): Sym | null {
  const isResolvedAtMerge = self.recordsModuleLinks || self.modulesResolvedAtMerge.some(other => other.equals(module));
  // Without `export =`, the module's own exports are in the table unchanged, and without an
  // `export *` there are no others.
  if (!isResolvedAtMerge && !(hasExportEquals ?? self.export(module, export_equals) !== null)) {
    const found = self.exportInTable(module, name);
    if (found !== null) return found;
    if (name === KNOWN_default || !self.hasExportStars(module)) return null;
  }
  return withExportsOfModule_ProgramLinkedOptionSymFn(self, module, links => links.exportInTable(name));
}

/** `getExportsOfModule(module)`, also while symbols are merged. `read` must not resolve anything. */
function withExportsOfModule<R>(self: Pinned<AliasResolver>, module: Sym, read: (a: Pinned<ModuleSymbolLinks>) => R): R {
  if (self.files.isMerged) return self.withModuleLinks(module, read);
  if (!self.files.recordsModuleLinks && !self.files.modulesResolvedAtMerge.some(other => other.equals(module)))
    return read(pinned(exportsOfModuleWorker(self, module)));
  {
    // See `Files.moduleLinksAtMerge`.
    using stored = self.files.moduleLinksAtMerge.lock();
    const links = stored.unsynchronizedValue.all().find(item => item[0].equals(module)) ?? null;
    if (links !== null) return read(links[1]);
  }
  // Not under the lock, because it resolves aliases, which can lead back here.
  const links = pinned(exportsOfModuleWorker(self, module));
  const linksRead = read(links);
  const stored = self.files.moduleLinksAtMerge.lock();
  try {
    if (!stored.unsynchronizedValue.all().some(x => x[0].equals(module))) stored.unsynchronizedValue.push([module, links]);
    return linksRead;
  } finally {
    stored.drop();
  }
}

/** `getExportsOfModule(module)`, also while symbols are merged. `read` must not resolve anything. */
function withExportsOfModule_AliasResolverSmallVecSyms8Fn(
  self: Pinned<AliasResolver>,
  module: Sym,
  read: (a: Pinned<ModuleSymbolLinks>) => Pinned<Vec<Sym>>,
): Vec<Sym> {
  if (self.files.isMerged) return self.withModuleLinksVec(module, read);
  if (!self.files.recordsModuleLinks && !self.files.modulesResolvedAtMerge.some(other => other.equals(module)))
    return read(pinned(exportsOfModuleWorker(self, module))).moved();
  {
    // See `Files.moduleLinksAtMerge`.
    using stored = self.files.moduleLinksAtMerge.lock();
    const links = stored.unsynchronizedValue.all().find(item => item[0].equals(module)) ?? null;
    if (links !== null) return read(links[1]).moved();
  }
  // Not under the lock, because it resolves aliases, which can lead back here.
  const links = pinned(exportsOfModuleWorker(self, module));
  const syms = read(links);
  const stored = self.files.moduleLinksAtMerge.lock();
  try {
    if (!stored.unsynchronizedValue.all().some(x => x[0].equals(module))) stored.unsynchronizedValue.push([module, links]);
    return syms.moved();
  } finally {
    stored.drop();
  }
}

/** `getExportsOfModule(module)`, also while symbols are merged. `read` must not resolve anything. */
function withExportsOfModule_ProgramLinkedOptionSymFn(
  self: Files,
  module: Sym,
  read: (a: Pinned<ModuleSymbolLinks>) => Sym | null,
): Sym | null {
  if (self.isMerged) return self.withModuleLinks(module, read);
  if (!self.recordsModuleLinks && !self.modulesResolvedAtMerge.some(other => other.equals(module)))
    return read(pinned(exportsOfModuleWorker_ProgramLinked(self, module)));
  {
    // See `Files.moduleLinksAtMerge`.
    using stored = self.moduleLinksAtMerge.lock();
    const links = stored.unsynchronizedValue.all().find(item => item[0].equals(module)) ?? null;
    if (links !== null) return read(links[1]);
  }
  // Not under the lock, because it resolves aliases, which can lead back here.
  const links = pinned(exportsOfModuleWorker_ProgramLinked(self, module));
  const sym = read(links);
  const stored = self.moduleLinksAtMerge.lock();
  try {
    if (!stored.unsynchronizedValue.all().some(x => x[0].equals(module))) stored.unsynchronizedValue.push([module, links]);
    return sym;
  } finally {
    stored.drop();
  }
}

/** `getExportsOfModuleWorker` */
function exportsOfModuleWorker(self: Pinned<AliasResolver>, module: Sym): ModuleSymbolLinks {
  self.resolveArena();
  const visit = pinned(
    new ExportsVisit(
      new Vec<Sym>(64),
      /* listedSymbols */ HashSet.default2(OfSym),
      /* nonTypeOnlyModules */ new Vec<Sym>(64),
      /* typeOnlyExportStarMap */ mapIn(AtomOfU32),
      new Vec<ExportCollision>(),
      /* foundDuplicateName */ false,
      /* hasReturned */ false,
    ),
  );
  const hasExportEquals = self.files.export(module, export_equals) !== null;
  // A module defined by an `export =` consists of one export that needs to be resolved.
  // `resolveExternalModuleSymbol` returns any other module as it is, merged or not.
  const value = hasExportEquals ? moduleValue(self, module) : module;
  const resolvedExports = visitExports(self, value, null, false, visit) ?? pinned(SymbolMap.newIn());
  // Its other exports are included if they are a type or a namespace and not a value.
  if (hasExportEquals) {
    const iterator = pinned(self.files.eachExport(module));
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [name, symbol] = next;
      if (name === export_equals || resolvedExports.containsKey(name)) continue;
      const flags = self.symbolFlags(symbol);
      if ((flags & (SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE)) !== 0 && (flags & SYM_FLAGS_VALUE) === 0) resolvedExports.insert(name, symbol);
    }
  }
  if (!visit.typeOnlyExportStarMap.isEmpty()) {
    const nonTypeOnlyNames = pinned(HashSet.default2<SemaAtom, typeof AtomOfU32>(AtomOfU32));
    for (const symbol of visit.nonTypeOnlyModules.all()) {
      const iterator = pinned(self.files.eachExport(symbol));
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const value = next[0];
        nonTypeOnlyNames.insert(value);
      }
    }
    visit.typeOnlyExportStarMap.retainAtom((name, given) => !nonTypeOnlyNames.has(name));
  }
  // Then the table follows from the tables of the files alone, and it is what `visit` returned.
  const isReusable =
    visit.visitedSymbols.length > 1 && !visit.foundDuplicateName && !self.files.hasTypeOnlyStars && self.files.isMerged && !hasExportEquals;
  const links: Pinned<ModuleSymbolLinks> = new ModuleSymbolLinks(
    resolvedExports.moved(),
    /* unmergedExports */ [],
    visit.typeOnlyExportStarMap.moved(),
    sliceIn(visit.exportCollisions.all()),
    isReusable ? sliceIn(visit.visitedSymbols.all()) : [],
    /* isSharedByClones */ self.files.isMerged && !hasExportEquals && !visit.hasReturned && visit.exportCollisions.length === 0,
  );
  if (self.files.isMerged) return self.files.withMergedExports(links);
  return links.moved();
}

/** `getExportsOfModuleWorker` */
function exportsOfModuleWorker_ProgramLinked(self: Files, module: Sym): ModuleSymbolLinks {
  self.arena();
  const visit = pinned(
    new ExportsVisit(
      new Vec<Sym>(64),
      /* listedSymbols */ HashSet.default2(OfSym),
      /* nonTypeOnlyModules */ new Vec<Sym>(64),
      /* typeOnlyExportStarMap */ mapIn(AtomOfU32),
      new Vec<ExportCollision>(),
      /* foundDuplicateName */ false,
      /* hasReturned */ false,
    ),
  );
  const hasExportEquals = self.export(module, export_equals) !== null;
  // A module defined by an `export =` consists of one export that needs to be resolved.
  // `resolveExternalModuleSymbol` returns any other module as it is, merged or not.
  const value = hasExportEquals ? moduleValue_ProgramLinked(self, module) : module;
  const resolvedExports = visitExports_ProgramLinked(self, value, null, false, visit) ?? pinned(SymbolMap.newIn());
  // Its other exports are included if they are a type or a namespace and not a value.
  if (hasExportEquals) {
    const iterator = pinned(self.eachExport(module));
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [name, symbol] = next;
      if (name === export_equals || resolvedExports.containsKey(name)) continue;
      const flags = symbolFlags(self, symbol);
      if ((flags & (SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE)) !== 0 && (flags & SYM_FLAGS_VALUE) === 0) resolvedExports.insert(name, symbol);
    }
  }
  if (!visit.typeOnlyExportStarMap.isEmpty()) {
    const nonTypeOnlyNames = pinned(HashSet.default2<SemaAtom, typeof AtomOfU32>(AtomOfU32));
    for (const symbol of visit.nonTypeOnlyModules.all()) {
      const iterator = pinned(self.eachExport(symbol));
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const value = next[0];
        nonTypeOnlyNames.insert(value);
      }
    }
    visit.typeOnlyExportStarMap.retainAtom((name, given) => !nonTypeOnlyNames.has(name));
  }
  // Then the table follows from the tables of the files alone, and it is what `visit` returned.
  const isReusable =
    visit.visitedSymbols.length > 1 && !visit.foundDuplicateName && !self.hasTypeOnlyStars && self.isMerged && !hasExportEquals;
  const links: Pinned<ModuleSymbolLinks> = new ModuleSymbolLinks(
    resolvedExports.moved(),
    /* unmergedExports */ [],
    visit.typeOnlyExportStarMap.moved(),
    sliceIn(visit.exportCollisions.all()),
    isReusable ? sliceIn(visit.visitedSymbols.all()) : [],
    /* isSharedByClones */ self.isMerged && !hasExportEquals && !visit.hasReturned && visit.exportCollisions.length === 0,
  );
  if (self.isMerged) return self.withMergedExports(links);
  return links.moved();
}

/** The links of `module` where `visit` would do for it what `getExportsOfModuleWorker` has done: it has been to none of those modules yet. */
function finishedVisit(self: Pinned<AliasResolver>, module: Sym, visit: Pinned<ExportsVisit>): Pinned<ModuleSymbolLinks> | null {
  "use inline";
  if (self.files.hasTypeOnlyStars) return null;
  const links = self.publishedModuleLinks(module);
  if (links === null) return null;
  return links.isWhatWouldBeReturned(visit) ? links : null;
}

/** The links of `module` where `visit` would do for it what `getExportsOfModuleWorker` has done: it has been to none of those modules yet. */
function finishedVisit_ProgramLinked(self: Files, module: Sym, visit: Pinned<ExportsVisit>): Pinned<ModuleSymbolLinks> | null {
  "use inline";
  if (self.hasTypeOnlyStars) return null;
  const links = publishedModuleLinks(self, module);
  if (links === null) return null;
  return links.isWhatWouldBeReturned(visit) ? links : null;
}

/**
 * `visit` of `getExportsOfModuleWorker`. `exportStar`: the `export *` that led here.
 * `isTypeOnly`: that one or an earlier one on the path has `type`.
 */
function visitExports(
  self: Pinned<AliasResolver>,
  symbol: Sym | null,
  exportStar: [FileId, StmtId] | null,
  isTypeOnly: boolean,
  visit: Pinned<ExportsVisit>,
): Pinned<SymbolMap> | null {
  if (symbol === null) return null;
  // Before the visited check: a plain `export *` reverts what an `export type *` of the same
  // module recorded.
  if (!isTypeOnly) visit.nonTypeOnlyModules.push(symbol);
  if (isListed_Sym(visit.visitedSymbols.all(), visit.listedSymbols, symbol)) {
    visit.hasReturned ||= visit.visitedSymbols.room[0].equals(symbol);
    return null;
  }
  visit.visitedSymbols.push(symbol);
  const ownExports = pinned(self.files.eachExportAs(symbol, true));
  const symbols = pinned(SymbolMap.fromExportsInTable(ownExports));
  const nestedSymbols = pinned(SymbolMap.newIn());
  // `ExportCollisionTable`: the `export *` that exported the name first.
  const lookupTable = pinned(new Vec<[u32, u32]>());
  const stars = pinned(self.files.exportStarsOf(symbol));
  const isOnlyStar = stars.length === 1;
  for (const node of stars.all()) {
    const kind = self.files.hir(node[0]).stmts[node[1]].kind;
    if (kind.kind !== StmtKindTag.ExportStar) continue;
    const { spec, typeOnly, mode } = kind;
    const mode2 = self.files.modeOfImport(node[0], mode);
    const resolvedModule = self.files.moduleOfSpecifierAs(node[0], spec, mode2);
    const isTypeOnly2 = isTypeOnly || typeOnly;
    const finished = resolvedModule !== null ? finishedVisit(self, resolvedModule, visit) : null;
    let visitedNow: Pinned<SymbolMap>;
    let exported: Pinned<SymbolMap>;
    if (finished !== null) {
      visit.visitedSymbols.add(finished.visited);
      if (visit.listedSymbols.all.length !== 0) visit.listedSymbols.extend<Lasting<Sym[]>>(finished.visited);
      exported = finished.resolvedExports;
    } else {
      const exported2 = visitExports(self, resolvedModule, node, isTypeOnly2, visit);
      if (exported2 === null) continue;
      visitedNow = exported2;
      exported = visitedNow;
    }
    // No name comes twice: in a row of files, each with a star over the one before, the two tables in between are most of the work.
    if (isOnlyStar) {
      symbols.extendWithMissing(exported);
      break;
    }
    nestedSymbols.reserve(exported.entries.length);
    lookupTable.reserve(exported.entries.length);
    // `extendExportSymbols`
    const syms = exported.entries.all();
    for (const [name, source] of syms) {
      if (name === KNOWN_default) continue;
      const [first, target] = nestedSymbols.findOrInsert(name, source);
      if (target === null) {
        lookupTable.push(node);
        continue;
      }
      visit.foundDuplicateName = true;
      const sym = resolveSymbol(self, target);
      const sourceSymbol = resolveSymbol(self, source);
      const isSameSymbol = sym === null || sourceSymbol === null ? sym === null && sourceSymbol === null : sym.equals(sourceSymbol);
      // The module's own exports take precedence.
      if (name === export_equals || symbols.containsKey(name)) continue;
      const needsTypes = !target.equals(source) && (mayNeedTypesToResolve(self, target) || mayNeedTypesToResolve(self, source));
      if (needsTypes || !isSameSymbol)
        visit.exportCollisions.push(
          new ExportCollision(/* duplicate */ node, lookupTable.room[first], name, /* symbols */ [target, source], needsTypes),
        );
    }
  }
  symbols.extendWithMissing(nestedSymbols);
  if (exportStar !== null) {
    const kind = self.files.hir(exportStar[0]).stmts[exportStar[1]].kind;
    if (kind.kind === StmtKindTag.ExportStar && kind.typeOnly) {
      const syms = symbols.entries.all();
      for (const [k] of syms) visit.typeOnlyExportStarMap.insert(k, exportStar);
    }
  }
  return symbols;
}

/**
 * `visit` of `getExportsOfModuleWorker`. `exportStar`: the `export *` that led here.
 * `isTypeOnly`: that one or an earlier one on the path has `type`.
 */
function visitExports_ProgramLinked(
  self: Files,
  symbol: Sym | null,
  exportStar: [FileId, StmtId] | null,
  isTypeOnly: boolean,
  visit: Pinned<ExportsVisit>,
): Pinned<SymbolMap> | null {
  if (symbol === null) return null;
  // Before the visited check: a plain `export *` reverts what an `export type *` of the same
  // module recorded.
  if (!isTypeOnly) visit.nonTypeOnlyModules.push(symbol);
  if (isListed_Sym(visit.visitedSymbols.all(), visit.listedSymbols, symbol)) {
    visit.hasReturned ||= visit.visitedSymbols.room[0].equals(symbol);
    return null;
  }
  visit.visitedSymbols.push(symbol);
  const ownExports = pinned(self.eachExportAs(symbol, true));
  const symbols = pinned(SymbolMap.fromExportsInTable(ownExports));
  const nestedSymbols = pinned(SymbolMap.newIn());
  // `ExportCollisionTable`: the `export *` that exported the name first.
  const lookupTable = pinned(new Vec<[u32, u32]>());
  const stars = pinned(self.exportStarsOf(symbol));
  const isOnlyStar = stars.length === 1;
  for (const node of stars.all()) {
    const kind = self.hir(node[0]).stmts[node[1]].kind;
    if (kind.kind !== StmtKindTag.ExportStar) continue;
    const { spec, typeOnly, mode } = kind;
    const mode2 = self.modeOfImport(node[0], mode);
    const resolvedModule = self.moduleOfSpecifierAs(node[0], spec, mode2);
    const isTypeOnly2 = isTypeOnly || typeOnly;
    const finished = resolvedModule !== null ? finishedVisit_ProgramLinked(self, resolvedModule, visit) : null;
    let visitedNow: Pinned<SymbolMap>;
    let exported: Pinned<SymbolMap>;
    if (finished !== null) {
      visit.visitedSymbols.add(finished.visited);
      if (visit.listedSymbols.all.length !== 0) visit.listedSymbols.extend<Lasting<Sym[]>>(finished.visited);
      exported = finished.resolvedExports;
    } else {
      const exported2 = visitExports_ProgramLinked(self, resolvedModule, node, isTypeOnly2, visit);
      if (exported2 === null) continue;
      visitedNow = exported2;
      exported = visitedNow;
    }
    // No name comes twice: in a row of files, each with a star over the one before, the two tables in between are most of the work.
    if (isOnlyStar) {
      symbols.extendWithMissing(exported);
      break;
    }
    nestedSymbols.reserve(exported.entries.length);
    lookupTable.reserve(exported.entries.length);
    // `extendExportSymbols`
    const syms = exported.entries.all();
    for (const [name, source] of syms) {
      if (name === KNOWN_default) continue;
      const [first, target] = nestedSymbols.findOrInsert(name, source);
      if (target === null) {
        lookupTable.push(node);
        continue;
      }
      visit.foundDuplicateName = true;
      const sym = resolveSymbol_ProgramLinked(self, target);
      const sourceSymbol = resolveSymbol_ProgramLinked(self, source);
      const isSameSymbol = sym === null || sourceSymbol === null ? sym === null && sourceSymbol === null : sym.equals(sourceSymbol);
      // The module's own exports take precedence.
      if (name === export_equals || symbols.containsKey(name)) continue;
      const needsTypes =
        !target.equals(source) && (mayNeedTypesToResolve_ProgramLinked(self, target) || mayNeedTypesToResolve_ProgramLinked(self, source));
      if (needsTypes || !isSameSymbol)
        visit.exportCollisions.push(
          new ExportCollision(/* duplicate */ node, lookupTable.room[first], name, /* symbols */ [target, source], needsTypes),
        );
    }
  }
  symbols.extendWithMissing(nestedSymbols);
  if (exportStar !== null) {
    const kind = self.hir(exportStar[0]).stmts[exportStar[1]].kind;
    if (kind.kind === StmtKindTag.ExportStar && kind.typeOnly) {
      const syms = symbols.entries.all();
      for (const [k] of syms) visit.typeOnlyExportStarMap.insert(k, exportStar);
    }
  }
  return symbols;
}

/** `resolveSymbol`. `null`: `unknownSymbol`. */
function resolveSymbol(self: Pinned<AliasResolver>, symbol: Sym): Sym | null {
  "use inline";
  if (self.files.isNonLocalAlias(symbol)) return self.resolveAlias(symbol);
  return symbol;
}

/** `resolveSymbol`. `null`: `unknownSymbol`. */
function resolveSymbol_ProgramLinked(self: Files, symbol: Sym): Sym | null {
  "use inline";
  if (self.isNonLocalAlias(symbol)) return resolveAlias(self, symbol);
  return symbol;
}

/**
 * True if `resolveSymbol(sym)` may be a symbol that isn't in the tables, which
 * `Checker.resolveAlias` finds from types. That's the case if, for `sym` or an alias on the
 * chain to its target, `resolveESModuleSymbol` or `combineValueAndTypeSymbols` may create one,
 * or the target may be a property.
 */
function mayNeedTypesToResolve(self: Pinned<AliasResolver>, sym: Sym): boolean {
  for (let i = 0; i < 32; i++) {
    if (!self.files.isNonLocalAlias(sym)) return false;
    const declarationOfAliasSymbol = self.files.declarationOfAliasSymbol(sym);
    if (
      (declarationOfAliasSymbol !== null &&
        (declarationOfAliasSymbol[1].kind === DeclKind.ImportNamespace || declarationOfAliasSymbol[1].kind === DeclKind.ExportStarAs)) ||
      isNamedImportFromExportEquals(self, sym)
    )
      return true;
    const next = aliasTarget(self, sym);
    if (next !== null && !next.equals(sym)) sym = next;
    else return next === null;
  }
  return false;
}

/**
 * True if `resolveSymbol(sym)` may be a symbol that isn't in the tables, which
 * `Checker.resolveAlias` finds from types. That's the case if, for `sym` or an alias on the
 * chain to its target, `resolveESModuleSymbol` or `combineValueAndTypeSymbols` may create one,
 * or the target may be a property.
 */
function mayNeedTypesToResolve_ProgramLinked(self: Files, sym: Sym): boolean {
  for (let i = 0; i < 32; i++) {
    if (!self.isNonLocalAlias(sym)) return false;
    const declarationOfAliasSymbol = self.declarationOfAliasSymbol(sym);
    if (
      (declarationOfAliasSymbol !== null &&
        (declarationOfAliasSymbol[1].kind === DeclKind.ImportNamespace || declarationOfAliasSymbol[1].kind === DeclKind.ExportStarAs)) ||
      isNamedImportFromExportEquals_ProgramLinked(self, sym)
    )
      return true;
    const next = aliasTarget(self, sym);
    if (next !== null && !next.equals(sym)) sym = next;
    else return next === null;
  }
  return false;
}

/**
 * `typeOnlyExportStarMap[name]` of `module`: the `export type *` that is the only path through
 * which it exports `name`.
 */
function typeOnlyExportStar(self: Pinned<AliasResolver>, module: Sym, name: SemaAtom): [FileId, StmtId] | null {
  if (!self.files.hasTypeOnlyStars) return null;
  return self.withModuleLinks(module, links => {
    return links.typeOnlyExportStarMap.get_2(name);
  });
}

/**
 * `typeOnlyExportStarMap[name]` of `module`: the `export type *` that is the only path through
 * which it exports `name`.
 */
function typeOnlyExportStar_ProgramLinked(self: Files, module: Sym, name: SemaAtom): [FileId, StmtId] | null {
  if (!self.hasTypeOnlyStars) return null;
  return self.withModuleLinks(module, links => {
    return links.typeOnlyExportStarMap.get_2(name);
  });
}

/**
 * `A.B.C` in `scope`: every name but the last resolves as a namespace, and the last must have
 * `meaning`.
 */
function resolveEntity(
  self: Pinned<AliasResolver>,
  file: FileId,
  scope: ScopeId,
  names: Lasting<SemaAtom[]>,
  meaning: SymFlags,
): Sym | null {
  "use inline";
  return resolveEntityWith(
    self,
    file,
    scope,
    names,
    meaning,
    false,
    new InTablesAliasResolverAsEntityNameLookup(new Ref<Pinned<AliasResolver>>(self)),
  );
}

/**
 * `A.B.C` in `scope`: every name but the last resolves as a namespace, and the last must have
 * `meaning`.
 */
function resolveEntity_ProgramLinked(self: Files, file: FileId, scope: ScopeId, names: Lasting<SemaAtom[]>, meaning: SymFlags): Sym | null {
  "use inline";
  return resolveEntityWith_ProgramLinked(
    self,
    file,
    scope,
    names,
    meaning,
    false,
    new InTablesProgramLinkedAsEntityNameLookup(new Ref<Files>(self)),
  );
}

/** `reportsErrors`: `!ignoreErrors`. */
function resolveEntityWith(
  self: Pinned<AliasResolver>,
  file: FileId,
  scope: ScopeId,
  names: Lasting<SemaAtom[]>,
  meaning: SymFlags,
  reportsErrors: boolean,
  symbols: EntityNameLookup,
): Sym | null {
  if (names.length === 0) return null;
  const to = names.length - 1;
  const last = names[names.length - 1];
  let qualifiers = subarray(names, 0, to);
  // `NodeIsMissing(name)`: a declaration whose name is missing is named "".
  if (names[0] === empty) return null;
  const scope2 = self.files.bound(file).scopeToResolveFrom(scope, names[0]);
  const lookup = (given: SymbolTable, tableEntry: Sym | null, meaning: SymFlags): Sym | null => {
    if (tableEntry === null) return null;
    return symbols.getSymbol(tableEntry, meaning);
  };
  if (qualifiers.length === 0) {
    const found = self.files.resolveInTables(file, scope2, last, meaning, reportsErrors, false, lookup);
    if (found instanceof ThrownU32AndMemberId) return null;
    return found;
  }
  const namespace = SYM_FLAGS_NAMESPACE;
  const found = self.files.resolveInTables(file, scope2, qualifiers[0], namespace, reportsErrors, false, lookup);
  const sym = found instanceof ThrownU32AndMemberId ? null : found;
  let first: Sym;
  if (sym !== null) {
    first = sym;
  } else if (sym === null && qualifiers[0] === globalThis) {
    // `globalThis.A.B`
    if (1 >= qualifiers.length) {
      const tableEntry = self.files.globals.get(last);
      return lookup({ kind: SymbolTableKind.Globals }, tableEntry, meaning);
    }
    const next = qualifiers[1];
    qualifiers = subarray(qualifiers, 1);
    const tableEntry = self.files.globals.get(next);
    const lookup2 = lookup({ kind: SymbolTableKind.Globals }, tableEntry, namespace);
    if (lookup2 === null) return null;
    first = lookup2;
  } else {
    return null;
  }
  const aliasAsWith = self.files.resolveAliasAsWith(first, namespace, symbols);
  if (aliasAsWith === null) return null;
  let container = aliasAsWith;
  for (let i = 1; i < qualifiers.length; i++) {
    const name = qualifiers[i];
    const member = memberAs(self, container, name, namespace, symbols);
    if (member === null) return null;
    container = member;
    const aliasAsWith = self.files.resolveAliasAsWith(container, namespace, symbols);
    if (aliasAsWith === null) return null;
    container = aliasAsWith;
  }
  return memberAs(self, container, last, meaning, symbols);
}

/** `reportsErrors`: `!ignoreErrors`. */
function resolveEntityWith_ProgramLinked(
  self: Files,
  file: FileId,
  scope: ScopeId,
  names: Lasting<SemaAtom[]>,
  meaning: SymFlags,
  reportsErrors: boolean,
  symbols: EntityNameLookup,
): Sym | null {
  if (names.length === 0) return null;
  const to = names.length - 1;
  const last = names[names.length - 1];
  let qualifiers = subarray(names, 0, to);
  // `NodeIsMissing(name)`: a declaration whose name is missing is named "".
  if (names[0] === empty) return null;
  const scope2 = self.bound(file).scopeToResolveFrom(scope, names[0]);
  const lookup = (given: SymbolTable, tableEntry: Sym | null, meaning: SymFlags): Sym | null => {
    if (tableEntry === null) return null;
    return symbols.getSymbol(tableEntry, meaning);
  };
  if (qualifiers.length === 0) {
    const found = self.resolveInTables(file, scope2, last, meaning, reportsErrors, false, lookup);
    if (found instanceof ThrownU32AndMemberId) return null;
    return found;
  }
  const namespace = SYM_FLAGS_NAMESPACE;
  const found = self.resolveInTables(file, scope2, qualifiers[0], namespace, reportsErrors, false, lookup);
  const sym = found instanceof ThrownU32AndMemberId ? null : found;
  let first: Sym;
  if (sym !== null) {
    first = sym;
  } else if (sym === null && qualifiers[0] === globalThis) {
    // `globalThis.A.B`
    if (1 >= qualifiers.length) {
      const tableEntry = self.globals.get(last);
      return lookup({ kind: SymbolTableKind.Globals }, tableEntry, meaning);
    }
    const next = qualifiers[1];
    qualifiers = subarray(qualifiers, 1);
    const tableEntry = self.globals.get(next);
    const lookup2 = lookup({ kind: SymbolTableKind.Globals }, tableEntry, namespace);
    if (lookup2 === null) return null;
    first = lookup2;
  } else {
    return null;
  }
  const aliasAsWith = self.resolveAliasAsWith(first, namespace, symbols);
  if (aliasAsWith === null) return null;
  let container = aliasAsWith;
  for (let i = 1; i < qualifiers.length; i++) {
    const name = qualifiers[i];
    const member = memberAs_ProgramLinked(self, container, name, namespace, symbols);
    if (member === null) return null;
    container = member;
    const aliasAsWith = self.resolveAliasAsWith(container, namespace, symbols);
    if (aliasAsWith === null) return null;
    container = aliasAsWith;
  }
  return memberAs_ProgramLinked(self, container, last, meaning, symbols);
}

/**
 * `resolveQualifiedName`: the export `name` of `namespace`, accepted only if it has the
 * requested meaning.
 */
function memberAs(self: Pinned<AliasResolver>, namespace: Sym, name: SemaAtom, meaning: SymFlags, symbols: EntityNameLookup): Sym | null {
  // `NodeIsMissing(right)`
  if (name === empty) return null;
  const tableEntry = namespaceMember(self, namespace, name);
  const found = symbols.getSymbol(tableEntry, meaning);
  // A namespace that is merged with a re-export can be resolved further.
  if (found !== null || (self.files.flags(namespace) & SYM_FLAGS_ALIAS) === 0) return found;
  const target = symbols.resolveAlias(namespace);
  if (target === null) return null;
  const tableEntry2 = namespaceMember(self, target, name);
  return symbols.getSymbol(tableEntry2, meaning);
}

/**
 * `resolveQualifiedName`: the export `name` of `namespace`, accepted only if it has the
 * requested meaning.
 */
function memberAs_ProgramLinked(self: Files, namespace: Sym, name: SemaAtom, meaning: SymFlags, symbols: EntityNameLookup): Sym | null {
  // `NodeIsMissing(right)`
  if (name === empty) return null;
  const tableEntry = namespaceMember_ProgramLinked(self, namespace, name);
  const found = symbols.getSymbol(tableEntry, meaning);
  // A namespace that is merged with a re-export can be resolved further.
  if (found !== null || (self.flags(namespace) & SYM_FLAGS_ALIAS) === 0) return found;
  const target = symbols.resolveAlias(namespace);
  if (target === null) return null;
  const tableEntry2 = namespaceMember_ProgramLinked(self, target, name);
  return symbols.getSymbol(tableEntry2, meaning);
}

/** A member of a namespace, a module or an enum. */
function namespaceMember(self: Pinned<AliasResolver>, container: Sym, name: SemaAtom): Sym | null {
  if ((self.files.flags(container) & SYM_FLAGS_MODULE) !== 0) return moduleExport(self, container, name);
  return self.files.export(container, name);
}

/** A member of a namespace, a module or an enum. */
function namespaceMember_ProgramLinked(self: Files, container: Sym, name: SemaAtom): Sym | null {
  if ((self.flags(container) & SYM_FLAGS_MODULE) !== 0) return moduleExport_ProgramLinked(self, container, name);
  return self.export(container, name);
}

/** `resolveAlias`. `null`: `unknownSymbol`. */
function resolveAlias(self: Files, sym: Sym): Sym | null {
  "use inline";
  const stored = self.storedAliasTarget(sym);
  if (stored !== undefined) return stored;
  return self.aliasLinksSym(sym).aliasTarget;
}

/** `Files.resolveAliasAsWith`, as far as the symbol tables can answer. */
function resolveAliasAs(self: Pinned<AliasResolver>, sym: Sym, meaning: SymFlags): Sym | null {
  "use inline";
  const ref: Gc<Ref<Pinned<AliasResolver>>> = new Ref<Pinned<AliasResolver>>(self);
  return self.files.resolveAliasAsWith(sym, meaning, new InTablesAliasResolverAsEntityNameLookup(ref));
}

/** `tryResolveAlias` */
function tryResolveAlias(self: Pinned<AliasResolver>, symbol: Sym): AliasSymbolLinks | null {
  "use inline";
  return !self.isAliasInProgress(symbol) ? self.aliasLinks(symbol) : null;
}

/**
 * `getResolvedSymbol` of the identifier `e` in `scope` of `file`, limited to its side effects
 * on aliases. It has no `resolvedSymbol` while the name is being looked up, so an alias that
 * the lookup resolves can get here again.
 */
function getResolvedSymbol(self: Pinned<AliasResolver>, file: FileId, e: ExprId, scope: ScopeId, name: SemaAtom): void {
  if (self.hasResolvedSymbol(file, e)) return;
  const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
  if (resolveName(self, file, scope, name, meaning, resolve) === null) {
    self.noteFailedLookup(file, e);
    onFailedToResolveSymbol(self, file, scope, name, meaning);
  }
  self.setResolvedSymbol(file, e);
}

/**
 * `onFailedToResolveSymbol`, limited to its side effects on aliases: `getSymbol` resolves an
 * alias of that name that doesn't have the meaning itself, and `getSpellingSuggestionForName`
 * resolves every alias it inspects.
 */
function onFailedToResolveSymbol(self: Pinned<AliasResolver>, file: FileId, scope: ScopeId, name: SemaAtom, meaning: SymFlags): void {
  // `checkAndReportErrorForUsingTypeAsNamespace`: the error is already determined.
  const types = (SYM_FLAGS_TYPE & ~SYM_FLAGS_NAMESPACE) >>> 0;
  if (meaning === SYM_FLAGS_NAMESPACE && resolveName(self, file, scope, name, types, resolve) !== null) return;
  // `checkAndReportErrorForUsingNamespaceAsTypeOrValue`, for a `meaning` that includes values.
  const namespace = SYM_FLAGS_NAMESPACE_MODULE;
  const f = (meaning: SymFlags): SymFlags | null => {
    const found = resolveName(self, file, scope, name, meaning, resolve);
    if (found === null) return null;
    const symbolFlags = self.symbolFlags(found);
    return symbolFlags !== 0x7fffffff ? symbolFlags : null;
  };
  const symFlags = f(namespace);
  if (symFlags !== null && (symFlags & namespace) !== 0) return;
  // `checkAndReportErrorForExportingPrimitiveType`, `checkAndReportErrorForUsingTypeAsValue`
  const bytes = self.files.atoms.bytes(name);
  if (
    isText(bytes, "any") ||
    isText(bytes, "string") ||
    isText(bytes, "number") ||
    isText(bytes, "boolean") ||
    isText(bytes, "never") ||
    isText(bytes, "unknown")
  )
    return;
  const f2 = (meaning: SymFlags): SymFlags | null => {
    const found = resolveName(self, file, scope, name, meaning, resolve);
    if (found === null) return null;
    const symbolFlags = self.symbolFlags(found);
    return symbolFlags !== 0x7fffffff ? symbolFlags : null;
  };
  const it = f2((SYM_FLAGS_TYPE & ~SYM_FLAGS_VALUE) >>> 0);
  if (it !== null && (it & SYM_FLAGS_TYPE) !== 0 && (it & SYM_FLAGS_VALUE) === 0) return;
  // `checkAndReportErrorForUsingValueAsType`
  if ((meaning & (SYM_FLAGS_TYPE & ~SYM_FLAGS_NAMESPACE)) !== 0) {
    const f3 = (meaning: SymFlags): SymFlags | null => {
      // `getSymbolFlags` of what the name resolves to with another meaning. Also `null` for an
      // alias that doesn't resolve.
      const found = resolveName(self, file, scope, name, meaning, resolve);
      if (found === null) return null;
      const symbolFlags = self.symbolFlags(found);
      return symbolFlags !== 0x7fffffff ? symbolFlags : null;
    };
    const symFlags = f3((SYM_FLAGS_VALUE & ~SYM_FLAGS_TYPE) >>> 0);
    if (symFlags !== null && (symFlags & SYM_FLAGS_NAMESPACE) === 0) return;
  }
  const name2 = self.files.atoms.bytes(name);
  // Only called for the aliases that the search resolves. The suggestion itself is for the
  // error, which the checker reports.
  let result: [SpellingSuggestion, boolean] | null | ThrownU32AndMemberId;
  const ref: Gc<Ref<Pinned<AliasResolver>>> = new Ref<Pinned<AliasResolver>>(self);
  const suggestedSymbol = filesSuggestedSymbolForNonexistentSymbol(
    self.files,
    [file, scope],
    [name, name2],
    meaning,
    new InTablesAliasResolverAsSuggestionLookup(ref),
    { kind: SuggestionGlobalsKind.Searched },
  );
  result = suggestedSymbol;
}

/** `resolveIndirectionAlias`. `typeOnly`: `typeOnlyDeclaration` of the source. */
function resolveIndirectionAlias(self: Pinned<AliasResolver>, target: Sym, typeOnly: Ref<TypeOnlyDeclaration | null>): Sym | null {
  const links = self.aliasLinks(target);
  typeOnly.value = typeOnly.value ?? links.typeOnlyDeclaration;
  // `getMergedSymbol(resolveAlias(target))`: see `resolvedAtMerge`.
  const aliasTarget = links.aliasTarget;
  return aliasTarget !== null ? self.files.canonical(aliasTarget) : null;
}

/**
 * `resolveESModuleSymbol`, limited to what the symbol tables can answer.
 * `namespaceImportIn`: the file, if `namespaceImport != nil`.
 */
function resolveEsModuleSymbol(
  self: Pinned<AliasResolver>,
  module: Sym,
  namespaceImportIn: FileId | null,
  typeOnly: Ref<TypeOnlyDeclaration | null>,
): Sym {
  "use inline";
  const symbol = self.files.externalModuleSymbol(module);
  return resolveEsModuleSymbolFrom(self, symbol, module, namespaceImportIn, typeOnly);
}

function resolveEsModuleSymbolFrom(
  self: Pinned<AliasResolver>,
  symbol: Sym,
  module: Sym,
  namespaceImportIn: FileId | null,
  typeOnly: Ref<TypeOnlyDeclaration | null>,
): Sym {
  // Where the tables can't resolve further, types may be able to, so a caller that
  // continues from here does it one step at a time.
  if (self.files.isNonLocalAlias(symbol)) symbol = resolveIndirectionAlias(self, symbol, typeOnly) ?? symbol;
  if (namespaceImportIn === null) return symbol;
  // `getTypeWithSyntheticDefaultOnly`: the only member is the synthetic `default`.
  if (self.files.isOnlyImportableAsDefault<FileId>(namespaceImportIn, module)) return symbol;
  // `hasSignatures(getTypeOfSymbol(symbol))`
  resolveMembersOfTypeOfSymbol(self, symbol);
  if (!hasExportsForMembers(self, symbol) || self.files.isShorthandAmbientModuleSymbol(symbol)) return symbol;
  const hasSignatures = SYM_FLAGS_FUNCTION | SYM_FLAGS_METHOD | SYM_FLAGS_CLASS;
  const hasSignatures2 = (self.files.flags(symbol) & hasSignatures) !== 0;
  // True if `cloneTypeAsModuleType` is called with the type itself. With a synthetic default
  // the members of `moduleType` are the properties of the type, which are resolved, or none
  // while it's being resolved.
  const isCloned =
    self.files.isCommonjsImportOfEsmFile<FileId>(namespaceImportIn, module) && moduleExportsExport(self, symbol) !== null
      ? hasSignatures2
      : (hasSignatures2 ||
          typeOfSymbolHasProperty(self, symbol, KNOWN_default) ||
          self.files.isCommonjsToNode(namespaceImportIn, module)) &&
        syntheticDefault<FileId>(self, namespaceImportIn, module) === null;
  // `newAnonymousType` has no `ObjectFlagsMembersResolved` to check.
  if (isCloned) getNamedMembers(self, symbol);
  return symbol;
}

/**
 * `resolveStructuredTypeMembers(getTypeOfSymbol(symbol))`, limited to what it does to aliases,
 * and to a type whose members are the exports of `symbol`.
 */
function resolveMembersOfTypeOfSymbol(self: Pinned<AliasResolver>, symbol: Sym): void {
  "use inline";
  if (hasExportsForMembers(self, symbol) && self.setMembersResolved(symbol) && !self.files.isShorthandAmbientModuleSymbol(symbol)) {
    getNamedMembers(self, symbol);
  }
}

/**
 * `getNamedMembers(getExportsOfSymbol(symbol), ..)`, limited to what it does to aliases: it
 * calls `symbolIsValue` on each, which resolves it if it's an alias.
 */
function getNamedMembers(self: Pinned<AliasResolver>, symbol: Sym): void {
  const flags = self.files.flags(symbol);
  // `getExportsOfSymbol`
  let aliases: Pinned<Vec<Sym>>;
  if ((flags & SYM_FLAGS_MODULE) !== 0) {
    aliases = withExportsOfModule_AliasResolverSmallVecSyms8Fn(self, symbol, links => {
      const all = links.resolvedExports.entries.all();
      const vec = pinned(new Vec<Sym>(64));
      for (const [, item] of all) {
        const flags = self.files.flags(item);
        if (!((flags & SYM_FLAGS_ALIAS) !== 0 && (flags & SYM_FLAGS_VALUE) === 0)) continue;
        vec.push(item);
      }
      return vec;
    });
  } else {
    const iterator = pinned(self.files.eachExport(symbol));
    const all = pinned(new Vec<Sym>(64));
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const item = next[1];
      const flags = self.files.flags(item);
      if (!((flags & SYM_FLAGS_ALIAS) !== 0 && (flags & SYM_FLAGS_VALUE) === 0)) continue;
      all.push(item);
    }
    aliases = all;
  }
  for (const alias of aliases.all()) symbolFlagsEx(self, alias, true, false);
}

/** `getTypeOfFuncClassEnumModule`: true if the members of `getTypeOfSymbol(symbol)` are the exports of `symbol`. */
function hasExportsForMembers(self: Pinned<AliasResolver>, symbol: Sym): boolean {
  const flags = self.files.flags(symbol);
  const hasExports = SYM_FLAGS_FUNCTION | SYM_FLAGS_METHOD | SYM_FLAGS_CLASS | SYM_FLAGS_ENUM | SYM_FLAGS_VALUE_MODULE;
  return (flags & (SYM_FLAGS_VARIABLE | SYM_FLAGS_PROPERTY)) === 0 && (flags & hasExports) !== 0;
}

/**
 * `resolveExportByName`, limited to what it does to aliases, which is nothing unless `module`
 * has `export =`: `getPropertyOfTypeEx(getTypeOfSymbol(exportValue), name, ..)` resolves the
 * members of the type, and calls `symbolIsValueEx` on the member `name`.
 */
function resolveExportByName(self: Pinned<AliasResolver>, module: Sym, name: SemaAtom): void {
  if (self.files.export(module, export_equals) === null) return;
  const value = moduleValue(self, module);
  if (!hasExportsForMembers(self, value)) return;
  resolveMembersOfTypeOfSymbol(self, value);
  typeOfSymbolHasProperty(self, value, name);
}

/**
 * `getPropertyOfTypeEx(getTypeOfSymbol(symbol), name, ..) != nil`, where the members of the
 * type are resolved and are the exports of `symbol`.
 */
function typeOfSymbolHasProperty(self: Pinned<AliasResolver>, symbol: Sym, name: SemaAtom): boolean {
  // `getExportsOfSymbol`
  const member = namespaceMember(self, symbol, name);
  // `symbolIsValueEx`
  if (member === null) return false;
  const value = SYM_FLAGS_VALUE;
  return (self.files.flags(member) & value) !== 0 || (symbolFlagsEx(self, member, true, false) & value) !== 0;
}

/** `getImmediateAliasedSymbol` */
function aliasTarget<Self extends Resolve>(self: Self, sym: Sym): Sym | null {
  return resolveAliasLinks(self, sym).immediateTarget;
}

/**
 * `errorNoModuleMemberSymbol` for `name`, which `decl` of `file` imports from `module`,
 * limited to its side effects on aliases: `reportNonExportedMember` resolves the local symbol
 * of that name, and the exports it's compared with (`getSymbolIfSameReference`). Skipped with
 * an `export =`, where only types tell whether there's a member.
 */
function errorNoModuleMemberSymbol(self: Pinned<AliasResolver>, file: FileId, decl: Decl, module: Sym, name: SemaAtom): void {
  if (
    self.files.options.noCheck ||
    self.files.export(module, export_equals) !== null ||
    (decl.kind !== DeclKind.Require && self.files.isOnlyImportableAsDefault<FileId>(file, module))
  )
    return;
  // `getSuggestedSymbolForNonexistentModule`: for an identifier, not for a string literal.
  const hir = self.files.hir(file);
  const start =
    decl.kind === DeclKind.ImportSpec
      ? hir.importSpecs[decl.value].importedPos
      : decl.kind === DeclKind.ExportSpec
        ? hir.exportSpecs[decl.value].localPos
        : 0xffffffff;
  const all = cowDeref_U8s(hir.text);
  const isIdentifier = !(start < all.length && (all[start] === 34 || all[start] === 39));
  const text = self.files.atoms.bytes(name);
  const hasSuggestion =
    isIdentifier &&
    withExportsOfModule(self, module, links => {
      return links.resolvedExports.entries
        .all()
        .some(x => (self.files.flags(x[1]) & SYM_FLAGS_MODULE_MEMBER) !== 0 && isClose(text, self.files.atoms.bytes(x[0])));
    });
  if (hasSuggestion || self.files.export(module, KNOWN_default) !== null) return;
  const local = self.files.localOfModule(module, name);
  if (local === null) return;
  // `findInMap`. The entry for the `export *` declarations isn't an alias.
  const exports = pinned(self.files.exports(module));
  const isExported = exports.all().some(([, symbol]) => {
    const resolved = resolveSymbol(self, self.files.canonical(symbol));
    const sym = resolved !== null ? self.files.canonical(resolved) : null;
    const resolved2 = resolveSymbol(self, self.files.canonical(local));
    const sym2 = resolved2 !== null ? self.files.canonical(resolved2) : null;
    return sym === null || sym2 === null ? sym === null && sym2 === null : sym.equals(sym2);
  });
  if (!isExported && self.files.hasExportStars(module)) {
    const resolved = resolveSymbol(self, self.files.canonical(local));
    resolved !== null ? self.files.canonical(resolved) : null;
  }
}

/**
 * `getTargetOfAliasDeclaration` for the declaration `decl` in `file` of `sym`: one step, to a
 * symbol that may itself be an alias.
 * `typeOnly`: `typeOnlyDeclaration` of `sym`.
 */
function targetOfAliasDeclaration(
  self: Pinned<AliasResolver>,
  sym: Sym,
  file: FileId,
  decl: Decl,
  externalModuleMember: [SemaAtom, ResolutionMode, SemaAtom] | null,
  typeOnly: Ref<TypeOnlyDeclaration | null>,
): Sym | null {
  const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
  // `getTargetOfImportSpecifier`, `getTargetOfExportSpecifier`
  if (externalModuleMember !== null) {
    const [spec, mode, name] = externalModuleMember;
    const moduleOfSpecifierAs = self.files.moduleOfSpecifierAs(file, spec, mode);
    let target: Sym | null;
    if (moduleOfSpecifierAs !== null) {
      const f = (module: Sym): Sym | null => {
        // `{ default as d }` is another syntax for the default import, but not in a
        // binding pattern.
        if (name === KNOWN_default && decl.kind !== DeclKind.Require) return defaultOfModule(self, file, module);
        const exportEquals = self.files.export(module, export_equals);
        const symbol = exportEquals ?? module;
        // `getExternalModuleMember`, `getExportOfModule`
        resolveEsModuleSymbolFrom(self, symbol, module, null, typeOnly);
        // `nameText != "" || name.Kind == KindStringLiteral`
        if (atomIsNone(name)) return null;
        if (self.files.isShorthandAmbientModuleSymbol(module)) return module;
        const star = typeOnlyExportStar(self, module, name);
        self.files.markSymbolOfAliasDeclarationIfTypeOnly([sym, file, decl], star, typeOnly);
        const hasExportEquals: boolean | null = exportEquals !== null;
        const member: Sym | null = moduleExportInTableWith(self, module, name, hasExportEquals);
        if (member === null) errorNoModuleMemberSymbol(self, file, decl, module, name);
        return member;
      };
      target = f(moduleOfSpecifierAs);
    } else {
      target = null;
    }
    self.files.markSymbolOfAliasDeclarationIfTypeOnly([sym, file, decl], null, typeOnly);
    return target;
  }
  const hir = self.files.hir(file);
  const bound = self.files.bound(file);
  let target: Sym | null;
  switch (decl.kind) {
    case DeclKind.ImportDefault: {
      const import_ = decl.value;
      // `getTargetOfImportClause`: without the module nothing is marked.
      const module = self.files.moduleOfSpecifierAs(
        file,
        hir.imports[import_].spec,
        self.files.modeOfImport(file, hir.imports[import_].mode),
      );
      if (module === null) return null;
      target = defaultOfModule(self, file, module);
      break;
    }
    case DeclKind.ImportNamespace: {
      const import_ = decl.value;
      // `getTargetOfNamespaceImport`
      const module = self.files.moduleOfSpecifierAs(
        file,
        hir.imports[import_].spec,
        self.files.modeOfImport(file, hir.imports[import_].mode),
      );
      if (module !== null) {
        block: {
          // The `JSImportDeclaration` of an `@import` tag isn't an `ImportDeclaration`.
          const isImportDeclaration = !fileInIsInJsdoc(hir, hir.imports[import_].namespacePos);
          const importIn = isImportDeclaration ? file : null;
          const symbol = resolveEsModuleSymbol(self, module, importIn, typeOnly);
          if (self.files.isCommonjsImportOfEsmFile<FileId>(file, module)) {
            const found = moduleExportsExport(self, symbol);
            if (found !== null) {
              target = found;
              break block;
            }
          }
          target = symbol;
        }
      } else {
        target = null;
      }
      break;
    }
    case DeclKind.ImportEquals: {
      const import_ = decl.value;
      const list = hir.importEquals;
      const importEqualsTarget = (list !== null ? list.all() : [])[import_].target;
      if (importEqualsTarget.kind === ImportEqualsTargetKind.Require) {
        const spec = importEqualsTarget.value;
        const module = self.files.moduleOfSpecifierAs(file, spec, self.files.modeOfRequire(file));
        target = module !== null ? requiredModuleSymbol(self, module) : null;
      } else {
        const names = importEqualsTarget.value;
        const range = names.range();
        const names2 = hir.names;
        const [from, to] = range;
        const names3 = pinned(new Vec<u32>(64));
        names3.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) names3.push(names2[i].text);
        // `getSymbolOfPartOfRightHandSideOfImportEquals`: `import a = b` resolves a
        // namespace, `import a = b.c` any meaning.
        const meaning2 = names3.length === 1 ? SYM_FLAGS_NAMESPACE : meaning;
        const list = bound.importEqualsScope;
        const scope = (list !== null ? list.all() : [])[import_];
        // `resolveEntityName` resolves each alias it finds, also one that is merged with a namespace, and
        // marks `getAliasDeclarationFromName(name)`.
        const end = names3.length + 1;
        for (let n = 1; n < end; n++) {
          const meaning = n === names3.length ? meaning2 : SYM_FLAGS_NAMESPACE;
          const found = resolveEntity(self, file, scope, subarray(names3.room, 0, n), meaning);
          if (found !== null && (self.files.flags(found) & SYM_FLAGS_ALIAS) !== 0) {
            self.aliasLinks(found);
            if (self.files.isTypeOnlyImportOrExportDeclaration(file, decl))
              self.files.markSymbolOfAliasDeclarationIfTypeOnly([sym, file, decl], null, typeOnly);
          }
        }
        const target = resolveEntity(self, file, scope, names3.all(), meaning2);
        if (target === null && resolveName(self, file, scope, names3.room[0], SYM_FLAGS_NAMESPACE, resolve) === null) {
          const namespace = SYM_FLAGS_NAMESPACE;
          onFailedToResolveSymbol(self, file, scope, names3.room[0], namespace);
        }
        return target;
      }
      break;
    }
    case DeclKind.ExportSpec: {
      const spec = decl.value;
      const all = cowDeref_U8s(hir.text);
      const at = hir.exportSpecs[spec].localPos;
      if (at < all.length && (all[at] === 34 || all[at] === 39)) {
        // `getTargetOfExportSpecifier` without `from`: `export { "a" as b }` refers to nothing.
        target = null;
        break;
      }
      const declSpec = decl.value;
      const scope = bound.exportScope[hir.exportSpecs[declSpec].export_];
      const target2 = resolveName(self, file, scope, hir.exportSpecs[declSpec].local, meaning, resolve);
      if (target2 === null) onFailedToResolveSymbol(self, file, scope, hir.exportSpecs[declSpec].local, meaning);
      target = target2;
      break;
    }
    case DeclKind.UmdGlobal: {
      // `getTargetOfNamespaceExportDeclaration`: `resolveExternalModuleSymbol` merges an
      // `export =`, and returns `node.Parent.Symbol()` as it is.
      const module = new Sym(file, bound.fileSymbol);
      const exportEquals = self.files.export(module, export_equals);
      target = exportEquals !== null ? self.files.canonical(exportEquals) : module;
      break;
    }
    case DeclKind.ExportStarAs: {
      const stmt = decl.value;
      // `getTargetOfNamespaceExport`
      const kind = hir.stmts[stmt].kind;
      if (kind.kind !== StmtKindTag.ExportStar) return null;
      const { spec, mode } = kind;
      const module = self.files.moduleOfSpecifierAs(file, spec, self.files.modeOfImport(file, mode));
      target = module !== null ? resolveEsModuleSymbol(self, module, null, typeOnly) : null;
      break;
    }
    case DeclKind.Require: {
      const pat = decl.value;
      // `getTargetOfImportEqualsDeclaration`: the whole required module.
      const requiredBy = bound.requiredBy(hir, pat);
      if (requiredBy === null) return null;
      const spec = requiredBy[0];
      const module = self.files.moduleOfSpecifierAs(file, spec, self.files.modeOfRequire(file));
      target = module !== null ? requiredModuleSymbol(self, module) : null;
      break;
    }
    default:
      return targetOfAliasLikeExpression(self, file, decl);
  }
  self.files.markSymbolOfAliasDeclarationIfTypeOnly([sym, file, decl], null, typeOnly);
  return target;
}

/**
 * `getTargetOfImportEqualsDeclaration`: the target of `import x = require(..)` and of `const x
 * = require(..)` of `module`.
 */
function requiredModuleSymbol(self: Pinned<AliasResolver>, module: Sym): Sym {
  const resolved = self.files.externalModuleSymbol(module);
  // `require()` gives the value that a loader has made of data, as TypeScript's `export =` of a JSON file does.
  const isMadeByLoader = filesIsCompiled(self.files, resolved.file) && self.files.hir(resolved.file).sourceLen === 0;
  if (isMadeByLoader) {
    const value = self.files.export(resolved, KNOWN_default);
    if (value !== null) return value;
  }
  return moduleExportsExport(self, resolved) ?? resolved;
}

/**
 * `getTargetOfExportAssignment`, `getTargetOfBinaryExpression`:
 * `getTargetOfAliasLikeExpression`, limited to what the symbol tables can answer.
 */
function targetOfAliasLikeExpression(self: Pinned<AliasResolver>, file: FileId, decl: Decl): Sym | null {
  const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
  const hir = self.files.hir(file);
  const bound = self.files.bound(file);
  const likeExpression = aliasLikeExpression(hir, decl);
  if (likeExpression === null) return null;
  // `getTargetOfAliasLikeExpression`: a class expression is its own symbol.
  const kind = hir.exprs[likeExpression].kind;
  if (kind.kind === ExprKindTag.Class) {
    const c = kind.value;
    return self.files.sym(file, bound.classSymbol[c]);
  }
  const names = pinned(new Vec<u32>(64));
  let at: ExprId = likeExpression;
  for (;;) {
    const kind = hir.exprs[at].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      names.push(name);
      break;
    }
    if (kind.kind === ExprKindTag.Dot) {
      const obj = kind.obj;
      names.push(kind.name);
      at = obj;
    } else {
      return null;
    }
  }
  reversePart(names.room, 0, names.length);
  const scope = arenaFewMapGet(bound.exprScope, likeExpression, u32Cmp);
  if (scope === null) return null;
  const target = resolveEntity(self, file, scope, names.all(), meaning);
  // `checkExpressionCached(expression)`
  if (target === null) getResolvedSymbol(self, file, at, scope, names.room[0]);
  return target;
}

/**
 * `checkExportAssignment` of the statement `stmt`, limited to its side effects on aliases.
 * True if the statement is in a namespace, where `checkExportAssignment` doesn't resolve what's exported.
 */
function checkExportAssignment(self: Pinned<AliasResolver>, file: FileId, stmt: StmtId): boolean {
  // `checkGrammarModuleElementContext`, and 1063 or 1319 in a namespace.
  let isChecked: boolean;
  const parentOfStmt = self.files.bound(file).parentOfStmt(stmt);
  let isInNamespace: boolean;
  if (parentOfStmt.kind === ParentKind.File) {
    isChecked = true;
    isInNamespace = false;
  } else if (parentOfStmt.kind === ParentKind.Module) {
    const m = parentOfStmt.value;
    const list = self.files.hir(file).modules;
    const moduleName = (list !== null ? list.all() : [])[m].name;
    const isNamespace = moduleName.kind === ModuleNameKind.Ident;
    isChecked = !isNamespace;
    isInNamespace = isNamespace;
  } else {
    isChecked = false;
    isInNamespace = false;
  }
  // `resolveEntityName`, then `checkExpressionCached` of what isn't found. No alias is in progress for it here.
  if (isChecked) {
    targetOfAliasLikeExpression(self, file, { kind: DeclKind.ExportExpr, value: stmt });
  }
  return isInNamespace;
}

function inTablesGetSymbol<R>(
  inTables: Ref<R>,
  tableEntry: Sym | null,
  meaning: SymFlags,
  means: (self: R, sym: Sym, meaning: SymFlags) => boolean,
): Sym | null {
  "use inline";
  return tableEntry !== null && means(inTables.value, tableEntry, meaning) ? tableEntry : null;
}

function inTablesResolveAlias<R extends Resolve>(self: Ref<R>, alias: Sym): Sym | null {
  return resolveAliasLinks(self.value, alias).aliasTarget;
}

function inTablesTryResolveAlias(self: Ref<Pinned<AliasResolver>>, candidate: Sym): SymFlags | null {
  const resolveAlias = tryResolveAlias(self.value, candidate);
  if (resolveAlias === null) return null;
  const target = resolveAlias.aliasTarget;
  // `unknownSymbol`
  return target !== null ? self.value.files.flags(target) : SYM_FLAGS_PROPERTY;
}

/**
 * `Resolve` while the tables are being filled. tsgo pushes `TypeSystemPropertyNameAliasTarget` on `typeResolutions`.
 * Here the aliases in progress belong to the resolver, which lives on one thread's stack.
 *
 * It reads the tables first, then its own buffer. A result computed while reading an alias in
 * progress depends on where the cycle was entered, and it's stored like any other, as in tsgo. So
 * the result depends on the order in which a resolver is queried.
 */
class AliasResolver implements Value {
  constructor(
    readonly files: Files,
    readonly inFlight: Inline<Pinned<AliasesInProgress>>,
    /** How many of `inFlight`, from the first, were in progress when the stack ran out. */
    public outOfStack: usize,
    /**
     * The number of times an alias was read while in progress, or was rejected because the stack
     * has no room for it.
     */
    public cycles: u32,
    /**
     * `null`: results are written to the tables immediately. For the merge, which is
     * single-threaded.
     */
    readonly buffer: Pinned<Resolved> | null,
    /** `Resolve.arena`, once it's been requested. */
    public arena: true | null,
    /** The symbols whose type has `ObjectFlagsMembersResolved`. */
    readonly membersResolved: Inline<Pinned<HashSet<Sym, typeof OfSym>>>,
    /** The identifiers passed to `getResolvedSymbol` that have a `resolvedSymbol`. */
    readonly resolvedSymbols: Inline<Pinned<HashSet<[FileId, ExprId], typeof OfFileIdAndExprId>>>,
    /**
     * The plan and the component this resolver links, if other components are linked and published concurrently.
     * `null` if no other thread writes to the tables while this resolver is in use.
     */
    public scope: [Pinned<LinkPlan>, u32] | null,
    /** The share of a split component that this resolver links, or `WHOLE_COMPONENT`. */
    public share: u32,
  ) {}

  resolveArena(this: Pinned<AliasResolver>): void {
    "use inline";
  }

  static new(files: Files, buffer: Pinned<Resolved> | null): AliasResolver {
    "use inline";
    return new AliasResolver(
      files,
      /* inFlight */ AliasesInProgress.default(),
      /* outOfStack */ 0,
      /* cycles */ 0,
      buffer,
      /* arena */ null,
      /* membersResolved */ HashSet.default2(OfSym),
      /* resolvedSymbols */ HashSet.default2(OfFileIdAndExprId),
      /* scope */ null,
      /* share */ WHOLE_COMPONENT,
    );
  }

  /** See `LinkPlan.mayRead`. Always true without a `scope`. */
  mayRead(this: Pinned<AliasResolver>, file: FileId): boolean {
    "use inline";
    const scope = this.scope;
    return scope === null || scope[0].mayRead(scope[1], this.share, file);
  }

  /** The module whose links are the links of `module`: see `ModuleSymbolLinks.isSharedByClones`. */
  linksHolder(this: Pinned<AliasResolver>, module: Sym): Sym {
    "use inline";
    const cloned = this.files.moduleOfClone(module);
    if (cloned !== null && this.withModuleLinks(cloned, it => it.isSharedByClones)) return cloned;
    return module;
  }

  symbolFlags(this: Pinned<AliasResolver>, sym: Sym): SymFlags {
    const flags = this.files.flags(sym);
    if ((flags & SYM_FLAGS_ALIAS) === 0) return flags;
    // The merge doesn't store any symbol flags, so only `mayRead` matters here.
    const stored = this.mayRead(sym.file) ? this.files.storedSymbolFlags(sym) : null;
    return stored ?? this.symbolFlagsOfAlias(sym);
  }

  resolveAlias(this: Pinned<AliasResolver>, sym: Sym): Sym | null {
    if ((this.files.flags(sym) & SYM_FLAGS_ALIAS) !== 0) return this.aliasLinks(sym).aliasTarget;
    return sym;
  }

  aliasLinks(this: Pinned<AliasResolver>, sym: Sym): AliasSymbolLinks {
    // A cycle of aliases can include a link that isn't an import, so it can span several components. Each
    // component's task walks the cycle itself: an alias is circular if it's in progress when the cycle closes.
    let mayRead = this.mayRead(sym.file);
    if (!mayRead) {
      const scope = this.scope;
      if (scope !== null) {
        mayRead = scope[0].aliasesAtMerge.has(sym);
      } else {
        mayRead = true;
      }
    }
    if (mayRead) {
      const known = this.files.aliasSymbolLinks.get(sym);
      if (known !== null) {
        let isCircular = !known.isCircular;
        if (!isCircular) {
          const scope = this.scope;
          if (scope !== null) {
            isCircular = scope[0].aliasesAtMerge.has(sym);
          } else {
            isCircular = true;
          }
        }
        if (isCircular) return known;
      }
    }
    const buffer = this.buffer;
    if (buffer !== null) {
      const known = buffer.aliasLinks.lookUp(sym);
      if (known !== undefined) {
        return known;
      }
    }
    // `pushTypeResolution`: a read of an alias in progress forms a cycle with every alias
    // pushed since.
    const inFlight = this.inFlight;
    const start = inFlight.placeOf(sym);
    if (start !== null) inFlight.noteCycleFrom(start);
    const isPushed = start === null && isSafeToRecurse(init());
    if (isPushed) inFlight.push(sym);
    else if (start === null) this.outOfStack = inFlight.len();
    if (!isPushed) {
      this.cycles = (this.cycles + 1) >>> 0;
      return AliasSymbolLinks.default();
    }
    let links = AliasSymbolLinks.default();
    const declarationOfAliasSymbol = this.files.declarationOfAliasSymbol(sym);
    if (declarationOfAliasSymbol !== null) {
      const [file, decl] = declarationOfAliasSymbol;
      const member = this.files.externalModuleMemberOf(file, decl);
      const ref = new Ref<TypeOnlyDeclaration | null>(links.typeOnlyDeclaration);
      const target2 = targetOfAliasDeclaration(this, sym, file, decl, member, ref);
      links = links.withTypeOnlyDeclaration(ref.value);
      const merged = target2 !== null ? this.files.canonical(target2) : null;
      // `getExternalModuleMember` returns the symbol as stored in the table of the module, and
      // `getTargetOfNamespaceExportDeclaration` the symbol of the file. `resolveEntityName`
      // and `resolveExternalModuleName` end with `getMergedSymbol`.
      const isAsInTable = member !== null || decl.kind === DeclKind.UmdGlobal;
      links = links.withImmediateTarget(isAsInTable && !this.files.isMerged ? target2 : merged);
      const target = links.immediateTarget;
      let sym2: Sym | null;
      if (target !== null && this.files.isNonLocalAlias(target)) {
        const ref = new Ref<TypeOnlyDeclaration | null>(links.typeOnlyDeclaration);
        const indirectionAlias = resolveIndirectionAlias(this, target, ref);
        links = links.withTypeOnlyDeclaration(ref.value);
        sym2 = indirectionAlias;
      } else if (isAsInTable) {
        sym2 = target2;
      } else {
        sym2 = target;
      }
      links = links.withAliasTarget(sym2);
    }
    // `popTypeResolution`
    const isInCycle = this.inFlight.pop();
    const left = this.inFlight.len();
    if (left < this.outOfStack) {
      this.outOfStack = left;
      links = links.withRanOutOfStack(true);
    }
    if (links.ranOutOfStack || isInCycle) {
      links = links.withAliasTarget(null);
      links = links.withIsCircular(true);
    }
    const buffer2 = this.buffer;
    if (buffer2 !== null) {
      return buffer2.aliasLinks.getOrInsert(sym, links);
    }
    return this.files.aliasSymbolLinks.insert(sym, links);
  }

  symbolFlagsOfAlias(this: Pinned<AliasResolver>, sym: Sym): SymFlags {
    const buffer = this.buffer;
    if (buffer !== null) {
      const known = buffer.symbolFlags.lookUp(sym);
      if (known !== undefined) {
        return known;
      }
    }
    const cycles = this.cycles;
    const flags = symbolFlagsEx(this, sym, false, false);
    // The flags of an alias in progress aren't its final flags.
    if (this.cycles === cycles) {
      const buffer = this.buffer;
      if (buffer !== null) {
        buffer.symbolFlags.insert(sym, flags);
      } else {
        const known = (flags | FLAGS_KNOWN) >>> 0;
        this.files.memo.symbolFlags.insert(sym, known);
      }
    }
    return flags;
  }

  publishedModuleLinks(this: Pinned<AliasResolver>, module: Sym): Pinned<ModuleSymbolLinks> | null {
    const scope = this.scope;
    if (scope === null) return null;
    const [plan, own] = scope;
    if (plan.componentOf(module.file) === own || !plan.mayRead(own, this.share, module.file)) return null;
    return this.files.memo.moduleLinks.get(module);
  }

  private moduleLinks(this: Pinned<AliasResolver>, module: Sym): Pinned<ModuleSymbolLinks> {
    const holder = this.linksHolder(module);
    const scope = this.scope;
    if (this.mayRead(holder.file) || (scope !== null && scope[0].modulesAtMerge.has(holder))) {
      const published = this.files.memo.moduleLinks.get(holder);
      if (published !== null) return published;
    }
    const buffer = this.buffer;
    const own = buffer !== null ? buffer.moduleLinks.get(holder) : null;
    if (own !== null) return own;
    // It can re-enter here for the same module. The first finished result wins, as in the
    // tables.
    const links = pinned(exportsOfModuleWorker(this, holder));
    return buffer !== null ? buffer.moduleLinks.getOrInsert(holder, links) : this.files.memo.moduleLinks.insert(holder, links);
  }

  linkModule(this: Pinned<AliasResolver>, module: Sym): void {
    this.moduleLinks(module);
  }

  withModuleLinks_3(this: Pinned<AliasResolver>, module: Sym, read: (a: Pinned<ModuleSymbolLinks>) => void): void {
    read(this.moduleLinks(module));
  }

  withModuleLinks<R>(this: Pinned<AliasResolver>, module: Sym, read: (a: Pinned<ModuleSymbolLinks>) => R): R {
    return read(this.moduleLinks(module));
  }

  withModuleLinksVec(this: Pinned<AliasResolver>, module: Sym, read: (a: Pinned<ModuleSymbolLinks>) => Pinned<Vec<Sym>>): Vec<Sym> {
    return read(this.moduleLinks(module)).moved();
  }

  setMembersResolved(this: Pinned<AliasResolver>, symbol: Sym): boolean {
    return this.membersResolved.insert(symbol);
  }

  isAliasInProgress(this: Pinned<AliasResolver>, sym: Sym): boolean {
    return this.inFlight.placeOf(sym) !== null;
  }

  hasResolvedSymbol(this: Pinned<AliasResolver>, file: FileId, e: ExprId): boolean {
    return this.resolvedSymbols.has([file, e]);
  }

  setResolvedSymbol(this: Pinned<AliasResolver>, file: FileId, e: ExprId): void {
    this.resolvedSymbols.insert([file, e]);
  }

  /** Only the link step records them. */
  noteFailedLookup(this: Pinned<AliasResolver>, file: FileId, e: ExprId): void {
    const buffer = this.buffer;
    if (buffer !== null) {
      const inProgress = pinned(vecOf(this.inFlight.getAliases().slice()));
      buffer.failedLookups.push(new FailedLookup(file, e, sliceIn(inProgress.all())));
    }
  }
}

/**
 * State shared by the tasks of `Files.linkComponents`. Each task links one component and publishes its results for
 * that component's symbols as soon as it's done. No other task publishes results for those symbols.
 *
 * A task's reads must not depend on how far other tasks have progressed. Of the link step's results, a task reads only
 * its own and those published by components at a lower level, waiting for them if necessary. It recomputes everything
 * else, even if the tables already have it. Entries stored by the merge are visible to every task.
 */
class LinkPlan implements Value {
  constructor(
    /** `Components.ofFile` */
    readonly componentByFile: Lasting<u32[]>,
    /** `Component.level`, indexed by component. */
    readonly levels: Inline<Pinned<Vec<u32>>>,
    /** Indexed by component. */
    readonly isPublished: Inline<Pinned<Vec<boolean>>>,
    /** Number of tasks sleeping in `mayRead`. */
    readonly asleep: Inline<Pinned<GuardedBy2<usize>>>,
    /** Wakes those tasks when a component is published. */
    readonly hasPublished: Condition,
    /**
     * Keys that the merge stored in `Files.aliasSymbolLinks`. `modulesAtMerge` is the same for
     * `Memo.moduleLinks`.
     */
    readonly aliasesAtMerge: Inline<Pinned<HashSet<Sym, typeof OfSym>>>,
    readonly modulesAtMerge: Inline<Pinned<HashSet<Sym, typeof OfSym>>>,
    /** For each file of a split component, the index of its share in `isSharePublished`. Empty if no component is split. */
    readonly shareByFile: Inline<Pinned<Vec<u32>>>,
    readonly isSharePublished: Inline<Pinned<Vec<boolean>>>,
  ) {}

  shareOf(this: Pinned<LinkPlan>, file: FileId): u32 {
    "use inline";
    return file < this.shareByFile.length ? this.shareByFile.room[file] : WHOLE_COMPONENT;
  }

  /**
   * Returns `u32::MAX` for a file that isn't in a component. Those files are linked after all
   * components.
   */
  componentOf(this: Pinned<LinkPlan>, file: FileId): u32 {
    return file < this.componentByFile.length ? this.componentByFile[file] : 0xffffffff;
  }

  /**
   * True if the task for component `own` may read the tables' entries for `file`'s symbols. Blocks until those
   * entries are published.
   *
   * This can't deadlock. A task only waits for a lower level, and some thread is always working on the lowest
   * unfinished component (`Files.linkComponents`). That component finishes without waiting, then the next one
   * does.
   */
  mayRead(this: Pinned<LinkPlan>, own: u32, ownShare: u32, file: FileId): boolean {
    const other = this.componentOf(file);
    // Nothing is published for the task's own symbols until it ends, so this read is
    // deterministic.
    if (other === own) {
      if (ownShare === WHOLE_COMPONENT) return true;
      const share = this.shareOf(file);
      // A share only publishes results that don't depend on the order of the queries.
      return share === ownShare || Ordered.load(this.isSharePublished.room, share);
    }
    const level = other < this.levels.length ? this.levels.room[other] : null;
    if (level === null || level >= this.levels.room[own]) return false;
    if (!Ordered.load(this.isPublished.room, other)) this.waitUntilPublished(other);
    return true;
  }

  waitUntilPublished(this: Pinned<LinkPlan>, other: u32): void {
    "use cold";
    pauseBeforeSleeping();
    // Recheck under the lock, which `setPublished` acquires after its store. Either this
    // thread observes the store, or `setPublished` observes `asleep > 0` and notifies.
    using asleep = this.asleep.lock();
    asleep.unsynchronizedValue++;
    while (!Ordered.load(this.isPublished.room, other)) this.hasPublished.waitGuarded(asleep);
    asleep.unsynchronizedValue--;
  }

  setPublished(this: Pinned<LinkPlan>, component: u32): void {
    Relaxed.store(this.isPublished.room, component, true);
    const made = this.asleep.lock();
    let holds: boolean;
    try {
      holds = made.unsynchronizedValue > 0;
    } finally {
      made.drop();
    }
    if (holds) this.hasPublished.notifyAll();
  }
}

const WHOLE_COMPONENT: u32 = 0xffffffff;

const MIN_FILES_TO_SPLIT: usize = 0x400;

const MIN_FILES_IN_SHARE: usize = 0x100;

/** True if one of `module`'s export collisions has its duplicate `export *` in another file. */
function isNested(given: [Sym, Pinned<ModuleSymbolLinks>]): boolean {
  "use inline";
  const [module, links] = given;
  return links.exportCollisions.some(x => x.duplicate[0] !== module.file);
}

/**
 * Spins briefly. Called before a thread sleeps to wait for a short piece of work on another thread. The spin lasts
 * about as long as waking a sleeping thread. If there's still nothing to do afterwards, the caller sleeps. Spinning
 * longer would take CPU time from the thread it's waiting for, when the process is limited to fewer CPUs than it has
 * threads.
 */
function pauseBeforeSleeping(): void {
  "use inline";
  for (let i = 0; i < 64; i++) spin();
}

/**
 * A link-step task's write buffer. It's dropped at the barrier after the step. What's published
 * from it lives in the arena of the thread that ran the task.
 */
class Resolved implements Value {
  /** The symbols that need linking */
  readonly linked: Inline<Pinned<Vec<Sym>>> = new Vec<Sym>();

  constructor(
    readonly aliasLinks: Inline<Pinned<HashMapHashMap<Sym, AliasSymbolLinks, typeof OfSym>>>,
    readonly symbolFlags: Inline<Pinned<HashMapHashMap<Sym, SymFlags, typeof OfSym>>>,
    /**
     * `aliasLinks` and `symbolFlags` are drained into these lists when the task ends. See
     * `Files.resolveFiles`.
     */
    readonly aliasLinksInOrder: Inline<Pinned<Vec<[Sym, AliasSymbolLinks]>>>,
    readonly symbolFlagsInOrder: Inline<Pinned<Vec<[Sym, SymFlags]>>>,
    readonly moduleLinks: Inline<Pinned<HashMapHashMap<Sym, Pinned<ModuleSymbolLinks>, typeof OfSym>>>,
    readonly decls: Inline<Pinned<Vec<[Sym, Lasting<[FileId, Decl][]>]>>>,
    readonly failedLookups: Inline<Pinned<Vec<FailedLookup>>>,
    /** An alias was read while in progress, so the results depend on the order of the queries. */
    public hasCycles: boolean,
  ) {}

  clear(this: Pinned<Resolved>): void {
    this.linked.length = 0;
    this.aliasLinksInOrder.length = 0;
    this.symbolFlagsInOrder.length = 0;
    this.moduleLinks.clear();
    this.failedLookups.length = 0;
  }

  static default(): Resolved {
    "use inline";
    return new Resolved(
      /* aliasLinks */ HashMapHashMap.default2(OfSym),
      /* symbolFlags */ HashMapHashMap.default2(OfSym),
      /* aliasLinksInOrder */ new Vec<[Sym, AliasSymbolLinks]>(),
      new Vec<[Sym, u32]>(),
      /* moduleLinks */ HashMapHashMap.default2(OfSym),
      /* decls */ new Vec<[Sym, Lasting<[u32, Decl][]>]>(),
      new Vec<FailedLookup>(),
      /* hasCycles */ false,
    );
  }
}

function resolveBeforeLink<R>(resolve: () => R): R {
  "use cold";
  return resolve();
}

function resolveBeforeLink_ModuleSymbolLinksFn(resolve: () => Pinned<ModuleSymbolLinks>): ModuleSymbolLinks {
  "use cold";
  return resolve().moved();
}

function resolveBeforeLink_ResultOptionSymU32AndMemberIdFn(
  resolve: () => Sym | null | ThrownU32AndMemberId,
): Sym | null | ThrownU32AndMemberId {
  "use cold";
  const result = resolve();
  if (result instanceof ThrownU32AndMemberId) return result;
  return result;
}

function fileIdMode(self: FileId, files: Files): ResolutionMode {
  return files.emitSyntaxOfImport(self);
}

function fileIdImporter(self: FileId): FileId | null {
  return self;
}

function mode(self: [FileId, ResolutionMode], given: Files): ResolutionMode {
  return self[1];
}

function importer(self: [FileId, ResolutionMode]): FileId | null {
  return self[0];
}

/** `GetJSXRuntimeImport` of `GetJSXImplicitImportBase`. */
export function jsxRuntimeOf(options: Pinned<Options>, hir: Pinned<FileInInArena>, atoms: Pinned<Interner>): Pinned<Buf> | null {
  if (hir.jsxPragmas.classic === true) return null;
  const runtime = options.jsx === JsxEmit.ReactJsxDev ? letters("jsx-dev-runtime") : letters("jsx-runtime");
  if (atomIsSome(hir.jsxPragmas.importSource)) return concat(atoms.bytes(hir.jsxPragmas.importSource), letters("/"), runtime);
  if (options.jsxRuntime.length !== 0) return options.jsxRuntime;
  return hir.jsxPragmas.classic === false ? concat(options.jsxImportSource.bytes(), letters("/"), runtime) : null;
}

function libFile(options: Pinned<Options>, lib: Bytes): Buf {
  return libFileIn(options.libDir.bytes(), lib);
}

function libFileIn(directory: Bytes, lib: Bytes): Buf {
  "use inline";
  if (lib.length === 0) return concat(directory, letters("/lib.d.ts"));
  return concat(directory, letters("/lib."), lib, letters(".d.ts"));
}

/** True if `directory` has every file of `Options.libs`. The files they refer to are next to them. */
export function hasLibraries(host: DynHost, options: Pinned<Options>, directory: Bytes): boolean {
  let left = options.libs.all();
  let found: boolean = true;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const file = pinned(libFileIn(directory, libFileStem(left2[0].bytes())));
    if (!host.isFile(file.bytes())) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * `GetLibFileName`: the `N` of the `lib.N.d.ts` that contains the library `lib`, a result of
 * `libName`.
 */
function libFileStem(lib: Bytes): Bytes {
  return libfallbacksGet(lib) ?? lib;
}

/**
 * `GetLibFileName` of the name `referenceText` in a `/// <reference lib>`. Another TypeScript version's
 * library directory may lack the file, in which case the name counts as unknown too.
 */
function referencedLib(host: DynHost, options: Pinned<Options>, referenceText: Bytes): Pinned<Buf> | null {
  const libFileName = getLibFileName(referenceText);
  return libFileName !== null && host.isFile(libFile(options, libFileName.bytes()).bytes()) ? libFileName : null;
}

/**
 * `ForEachDynamicImportOrRequireCall`: it looks at each `import` and `require` in the text, and
 * takes the node around it (`GetNodeAtPosition`, which doesn't descend into tokens). So a call is
 * found one more time for each such word in its specifier, or in a comment inside or before it.
 */
function dynamicImports(hir: Pinned<FileInInArena>): Vec<SpecifierUse> {
  const text = cowDeref_U8s(hir.text);
  const all = hir.specifierUses;
  const uses = pinned(new Vec<SpecifierUse>());
  for (const item of all) {
    if (!specifierKindIsDynamic(item.kind)) continue;
    uses.push(item);
  }
  sharedSortByKey(uses.all(), u => u.pos, u32Cmp);
  const words = pinned(findImportOrRequire(text));
  // From `node.Pos()` to the first child that isn't a token. A call has none before the token
  // after its specifier. In an import type the specifier is in a `LiteralType`.
  const ranges = pinned(new Vec<[usize, usize, SpecifierUse]>());
  const wordsAll = words.all();
  for (const [at, end] of wordsAll) {
    const open = skipTrivia(text, end);
    if (!(open < text.length && text[open] === ch("("))) continue;
    const specifier = skipTrivia(text, open + 1);
    const key = specifier >>> 0;
    const u = searchBy(uses.all(), x => orderOf(x.pos, key));
    if (!!(u instanceof ThrownUsize)) continue;
    let end2: usize = open + 1;
    if (specifierKindIsCall(uses.room[u].kind)) {
      end2 = specifier + 1;
      while (end2 < text.length && text[end2] !== text[specifier]) end2 += text[end2] === ch("\\") ? 2 : 1;
      end2 = skipTrivia(text, end2 + 1);
    }
    ranges.push([skipTriviaBack(text, at), end2, uses.room[u]]);
  }
  const found = pinned(new Vec<SpecifierUse>());
  let ranges2 = ranges.all();
  const all2 = words.all();
  for (const [at] of all2) {
    for (;;) {
      const left = ranges2;
      if (!(left.length > 0 && left[0][1] <= at)) break;
      ranges2 = subarray(left, 1);
      if (left[0] === null) break;
    }
    if (ranges2.length > 0) {
      const start = ranges2[0][0];
      const u = ranges2[0][2];
      if (start <= at) found.push(u);
    }
  }
  return found.moved();
}

/**
 * `collectModuleReferences`: `IsAmbientModule(node) && (inAmbientModule ||
 * HasSyntacticModifier(node, ModifierFlagsAmbient) || file.IsDeclarationFile)`
 */
function ambientModule(hir: Pinned<FileInInArena>, s: StmtId, isInAmbientModule: boolean): ModuleId | null {
  const kind = hir.stmts[s].kind;
  if (kind.kind !== StmtKindTag.Module) return null;
  const m = kind.value;
  const holds = isInAmbientModule || ((hir.modules !== null ? hir.modules.all() : [])[m].flags & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT;
  const isAmbient = holds || hir.kind === FileKind.Declaration;
  let holds2 = isAmbient;
  if (holds2) {
    const list = hir.modules;
    const moduleName = (list !== null ? list.all() : [])[m].name;
    holds2 = moduleName.kind !== ModuleNameKind.Ident;
  }
  return holds2 ? m : null;
}

/**
 * `collectModuleReferences`: the import and export statements that it visits, in order, each with its start, its end
 * and `inAmbientModule`. It visits the file's statements and, in a script, those of the ambient modules the file
 * declares. It doesn't visit module augmentations or namespaces.
 */
let roomsForSpecifiers: PerThread<RoomsForSpecifiers | null> = null;

/** What `Files.loadParsed` works with */
class RoomsForSpecifiers {
  readonly visited: Inline<Pinned<Vec<[u32, u32, boolean]>>> = new Vec<[u32, u32, boolean]>();
  readonly moduleNames: Inline<Pinned<Vec<[u32, ResolutionMode, boolean]>>> = new Vec<[u32, ResolutionMode, boolean]>();
  readonly keyedNames: Inline<Pinned<Vec<[[boolean, u32], [u32, ResolutionMode, boolean]]>>> = new Vec<
    [[boolean, u32], [u32, ResolutionMode, boolean]]
  >();
  readonly usesBySpecifier: Inline<Pinned<Vec<[u32, u32]>>> = new Vec<[u32, u32]>();
  readonly specifiersToResolve: Inline<Pinned<Vec<u32>>> = new Vec<u32>();

  static take(): RoomsForSpecifiers {
    const rooms = roomsForSpecifiers ?? new RoomsForSpecifiers();
    roomsForSpecifiers = null;
    rooms.visited.length = 0;
    rooms.moduleNames.length = 0;
    rooms.keyedNames.length = 0;
    rooms.usesBySpecifier.length = 0;
    rooms.specifiersToResolve.length = 0;
    return rooms;
  }
}

function moduleReferences(hir: Pinned<FileInInArena>, references: Pinned<Vec<[u32, u32, boolean]>>): void {
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const s = stmtIdFrom(all[i]);
    const kind = hir.stmts[s].kind;
    const isImportOrReexport =
      kind.kind === StmtKindTag.Import ||
      kind.kind === StmtKindTag.ImportEquals ||
      kind.kind === StmtKindTag.ExportNamed ||
      kind.kind === StmtKindTag.ExportStar;
    if (isImportOrReexport) references.push([hir.stmts[s].start, hir.stmts[s].loc.end, false]);
    if (!isImportOrReexport) {
      const m = ambientModule(hir, s, false);
      if (m !== null) {
        const list = hir.modules;
        if (!fileInIsModuleFor(hir, (list !== null ? list.all() : [])[m].name)) {
          const modules = hir.modules;
          const pair = (modules !== null ? modules.all() : [])[m].body.range();
          const ids = hir.ids;
          const [pairFrom, to] = pair;
          for (let i2 = pairFrom; i2 < to; i2++) {
            const s = stmtIdFrom(ids[i2]);
            const kind = hir.stmts[s].kind;
            const isImportOrReexport =
              kind.kind === StmtKindTag.Import ||
              kind.kind === StmtKindTag.ImportEquals ||
              kind.kind === StmtKindTag.ExportNamed ||
              kind.kind === StmtKindTag.ExportStar;
            // `IsAnyImportOrReExport`
            if (isImportOrReexport) references.push([hir.stmts[s].start, hir.stmts[s].loc.end, true]);
          }
        }
      }
    }
  }
  // The one for an `@import` inside a statement comes before that statement.
  if (
    !allFrom(1, references.length, i => {
      const reference = references.room[i - 1];
      const referencesReference = references.room[i];
      const x = reference[0];
      const referencesReferenceX = referencesReference[0];
      const referenceX = reference[1];
      const x2 = referencesReference[1];
      const x3 = reference[2];
      const x4 = referencesReference[2];
      return (orderOf(x, referencesReferenceX) || orderOf(referenceX, x2) || bitOf(x3) - bitOf(x4)) <= 0;
    })
  ) {
    sharedSortUnstable8(references.all());
  }
}

/** True if `u` is one of `file.Imports()`. `visited`: the `moduleReferences` of the file. */
function isAmongImports(visited: Lasting<[u32, u32, boolean][]>, atoms: Pinned<Interner>, u: SpecifierUse): boolean {
  // `ForEachDynamicImportOrRequireCall` looks at the whole text.
  if (specifierKindIsDynamic(u.kind)) return atomIsSome(u.spec);
  const after = partitionPoint(visited, 0, visited.length, statement => statement[0] <= u.pos);
  // "Relative external module names are not permitted."
  if (after < 1) return false;
  const [, end, isInAmbientModule] = visited[after - 1];
  return u.pos < end && !(isInAmbientModule && isRelative(atoms.bytes(u.spec)));
}

/** `file.ModuleAugmentations` (`collectModuleReferences`), as the declarations whose names they are. */
function moduleAugmentations(hir: Pinned<FileInInArena>, atoms: Pinned<Interner>): Vec<ModuleId> {
  const augmentations = pinned(new Vec<u32>());
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const s = stmtIdFrom(all[i]);
    const m = ambientModule(hir, s, false);
    if (m === null) continue;
    const list = hir.modules;
    if (fileInIsModuleFor(hir, (list !== null ? list.all() : [])[m].name)) {
      augmentations.push(m);
      continue;
    }
    const modules = hir.modules;
    const pair = (modules !== null ? modules.all() : [])[m].body.range();
    const ids = hir.ids;
    const [pairFrom, pairTo] = pair;
    for (let i2 = pairFrom; i2 < pairTo; i2++) {
      const nested = ambientModule(hir, stmtIdFrom(ids[i2]), true);
      if (nested === null) continue;
      const list = hir.modules;
      const moduleName = (list !== null ? list.all() : [])[nested].name;
      if (moduleName.kind === ModuleNameKind.String && isRelative(atoms.bytes(moduleName.value))) continue;
      augmentations.push(nested);
    }
  }
  return augmentations.moved();
}

/**
 * True if `mergeModuleAugmentation` merges `symbol`, which a `declare global` or a `declare module
 * "m"` declares. It only does so for `symbol.Declarations[0]`, so that has to be one of
 * `collected`, the `moduleAugmentations` of the file.
 */
function mergesModuleAugmentation(bound: Pinned<BoundInInArena>, collected: Lasting<ModuleId[]>, symbol: SymbolId): boolean {
  const all = bound.symbol(symbol).decls;
  const decl = all.length > 0 ? all[0] : null;
  if (decl !== null && decl.kind === DeclKind.Module) {
    const first = decl.value;
    if (collected.includes(first)) return true;
  }
  return false;
}

/** `resolveLibrary`'s arguments. */
class LibraryName implements Value {
  constructor(
    /** `getLibraryNameFromLibFileName` */
    readonly name: Pinned<Buf>,
    /** `getInferredLibraryNameResolveFrom` */
    readonly from: Pinned<Buf>,
  ) {}
}

function libraryNameAndResolveFrom(options: Pinned<Options>, lib: Bytes): LibraryName {
  // `dom.iterable` is `@typescript/lib-dom/iterable`, `es2015.symbol.wellknown` is
  // `@typescript/lib-es2015/symbol-wellknown`.
  const name = pinned(Buf.ofText("@typescript/lib-"));
  const iterator = split(lib, letters("."));
  let count = 0;
  for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
    const i = count++;
    if (i !== 0) {
      if (i === 1) name.push(ch("/"));
      else name.push(ch("-"));
    }
    name.add(part);
  }
  const from = pinned(concat(options.baseDir.bytes(), letters("/__lib_node_modules_lookup_lib."), lib, letters(".d.ts__.ts")));
  return new LibraryName(name, from);
}

/**
 * `pathForLibFile`: the path `lib.<lib>.d.ts` is read from. The task for it has a `libFile`,
 * replaced or not.
 */
function libPath(resolver: Pinned<Resolver>, options: Pinned<Options>, lib: Bytes): Buf {
  // `name != "lib.d.ts"`
  if (options.libReplacement && lib.length !== 0) {
    const libraryNameAndResolve = libraryNameAndResolveFrom(options, lib);
    const { name, from } = libraryNameAndResolve;
    // `resolveLibrary`: always resolved the way `require` resolves.
    const found = resolver.resolveModuleName(name.bytes(), from.bytes(), ResolutionMode.Require);
    if (found !== null) return Buf.of(found.fileName);
  }
  return libFile(options, lib);
}

/**
 * `pathForLibFile`, as far as `traceResolution` exposes it. The first time it's called for `lib`,
 * the resolution's lookups go through `cache`, and `libResolution.trace` is added to `resolutions`
 * (`pathForLibFileResolutions`), which is sorted by key.
 */
function tracePathForLibFile(
  host: DynHost,
  resolver: Pinned<Resolver>,
  options: Pinned<Options>,
  lib: Bytes,
  cache: Pinned<PackageJsonInfoCache>,
  resolutions: Pinned<Vec<[Pinned<Buf>, Pinned<Records<DiagAndArgs>>]>>,
): void {
  // `name != "lib.d.ts"`
  if (!options.libReplacement || lib.length === 0) return;
  const libraryNameAndResolve = libraryNameAndResolveFrom(options, lib);
  const { name, from } = libraryNameAndResolve;
  const path = toPath(from.bytes(), host.isCaseSensitive());
  const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
  const at = searchBy(resolutions.all(), known => orderOfBytes(known[0].bytes(), buf.bytes()));
  if (!(at instanceof ThrownUsize)) return;
  const at2 = at.error;
  const tracer = pinned(new Records<DiagAndArgs>());
  resolver.resolveModuleNameTraced(name.bytes(), from.bytes(), ResolutionMode.Require, tracer);
  const trace = pinned(tracerIntoTraces(tracer));
  cache.getPackageJsonInfos(host, trace.all());
  resolutions.insert(at2, [buf, trace]);
}

/** `unsupportedExtensionError` for `path`, a result of `libPath`. */
function unsupportedExtensionOfLib(host: DynHost, options: Pinned<Options>, path: Bytes): u32 | null {
  "use inline";
  if (!options.libReplacement) return null;
  const extensionError = unsupportedExtensionError(options, path, host.isCaseSensitive());
  return extensionError !== null && host.scriptKind(path) === null ? extensionError : null;
}

/** `HasExtension` */
function hasExtension(path: Bytes): boolean {
  const path2 = stripSuffix(path, "/") ?? path;
  for (let i = path2.length - 1; i >= 0; i--) {
    const byte = path2[i];
    if (byte === ch(".")) return true;
    if (byte === ch("/")) return false;
  }
  return false;
}

/**
 * The first test of `getSourceFileFromReference` and of `parseTask.load`: the error code for a file name whose
 * extension isn't supported (`isSupportedExtension` of `GetCanonicalFileName`). JavaScript needs `allowJs`, JSON needs
 * `resolveJsonModule`. `null` for a name without an extension.
 */
function unsupportedExtensionError(options: Pinned<Options>, path: Bytes, isCaseSensitive: boolean): u32 | null {
  if (!hasExtension(path)) return null;
  if (isCaseSensitive) return unsupportedExtensionErrorOfCanonicalName(options, path);
  using buffer = pinned(pathBufferPoolGet());
  const canonicalFileName = toPathIn(path, false, buffer.buf);
  return unsupportedExtensionErrorOfCanonicalName(options, cowDeref_U8s(canonicalFileName));
}

function unsupportedExtensionErrorOfCanonicalName(options: Pinned<Options>, canonicalFileName: Bytes): u32 | null {
  const isSupported =
    hasTsImplementationExtension(canonicalFileName) ||
    (options.allowJs && resolveIsJavascript(canonicalFileName)) ||
    (options.resolveJsonModule && endsWithText(canonicalFileName, ".json"));
  if (isSupported) return null;
  return resolveIsJavascript(canonicalFileName) ? 6504 : 6054;
}

/** The full diagnostic for the error `code` that `referencedFile` returns for the file at `path`. */
function referenceProblem(options: Pinned<Options>, code: u32, path: Bytes): Problem {
  const fileName = displayedPath(path);
  if (code === 6504 || code === 6053) return Problem.new(code, [cowDeref_U8s(fileName)], { kind: ConfigLocationKind.Nowhere });
  const extensions = pinned(new Vec<Bytes>());
  for (const option of supportedExtensions(options)) extensions.add(option);
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const extension of extensions.all()) {
    if (!isFirst) buf.addShort(0x27202c27n, 4);
    isFirst = false;
    buf.add(extension);
  }
  const quoted = pinned(concat(letters("'"), buf.bytes(), letters("'")));
  return Problem.new(code, [cowDeref_U8s(fileName), quoted.bytes()], { kind: ConfigLocationKind.Nowhere });
}

/**
 * `resolveTripleslashPathReference`: the path that the `/// <reference path>` with the value
 * `referenceText` in the file at `from` refers to. `NormalizePath` keeps a separator at the end.
 */
export function referencedPath(referenceText: Bytes, from: Bytes): Buf {
  const path = pinned(join(parentDirectory(from), referenceText));
  if (hasTrailingDirectorySeparator(referenceText) && !endsWithText(path.bytes(), "/")) path.push(ch("/"));
  return path.moved();
}

/**
 * `getSourceFileFromReference`: the file that a `/// <reference path>` in `from` resolves to,
 * where `name` is the referenced path; or else the error reported for it.
 */
function referencedFile(host: DynHost, options: Pinned<Options>, name: Bytes, from: Bytes): Pinned<Buf> | ThrownU32 {
  const isCaseSensitive = host.isCaseSensitive();
  // With an extension, it's that exact file or nothing.
  if (hasExtension(name)) {
    const code = unsupportedExtensionError(options, name, isCaseSensitive);
    if (code !== null && host.scriptKind(name) === null) return new ThrownU32(code);
    if (!host.isFile(name)) return new ThrownU32(6053);
    if (isSamePath(name, from, isCaseSensitive)) return new ThrownU32(1006);
    return Buf.of(name);
  }
  if (host.scriptKind(name) !== null) {
    if (host.isFile(name)) return Buf.of(name);
    return new ThrownU32(6053);
  }
  const all = supportedExtensions(options)[0];
  let found: Pinned<Buf> | null = null;
  for (const item of all) {
    const nameConcat = pinned(concat(name, item));
    if (host.isFile(nameConcat.bytes())) {
      found = nameConcat;
      break;
    }
  }
  if (found === null) return new ThrownU32(6231);
  return found;
}

/** `UsesWildcardTypes` */
function usesWildcardTypes(options: Pinned<Options>): boolean {
  const types = options.types;
  const all: Lasting<Pinned<Vec<Pinned<Buf>>>[]> = types !== null ? [types] : [];
  let found: boolean = false;
  outer: for (const part of all) {
    for (const item of part.all()) {
      if (isText(item.bytes(), "*")) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

/** The `N` of each `/// <reference lib="N" />` in the file at `path`. */
export function libsReferencedBy(host: DynHost, path: Bytes): Vec<Pinned<Buf>> {
  const text = host.read(path);
  if (text === null) return new Vec<Pinned<Buf>>();
  const session = pinned(Session.new());
  try {
    const atoms = Interner.newIn(session);
    const hir = host.parse(path, cowDeref_U8s(text), atoms, ParseOptions.default());
    const list = hir.references;
    const all: Lasting<[ReferenceKind, u32, u32, ResolutionMode][]> = list !== null ? list.all() : [];
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of all) {
      if (item[0] !== ReferenceKind.Lib) continue;
      vec.push(libName(atoms.bytes(item[1])));
    }
    return vec.moved();
  } finally {
    session.drop();
  }
}

/**
 * `GetAutomaticTypeDirectiveNames`: the entries of `compilerOptions.types`. A `*` in it represents
 * every package under the type roots.
 */
function automaticTypeDirectives(host: DynHost, resolver: Pinned<Resolver>, options: Pinned<Options>): Vec<Pinned<Buf>> {
  // Since TypeScript 6.0 nothing under `node_modules/@types` is included unless something
  // requests it.
  const types = options.types;
  if (types === null) return new Vec<Pinned<Buf>>();
  if (!usesWildcardTypes(options)) return vecOf<Pinned<Buf>>(types.all().map(x => pinned(x.clone())));
  const packages = pinned(new Vec<Pinned<Buf>>());
  for (const root of options.effectiveTypeRoots().all()) {
    const names = host.listDir(root.bytes());
    sharedSortUnstable10(names.all());
    for (const name of names.all()) {
      if (!host.isDir(inside(root.bytes(), name.bytes()).bytes())) continue;
      // `CombinePaths(root, normalized)`: a name can be a root (`c:`) or have a `\`.
      const dir = pinned(join(root.bytes(), name.bytes()));
      // `Typings.Null`: `"typings": null` is how a package declares that it isn't needed.
      // `Null` stays set whatever value follows for the same name.
      const fields = resolver.packageJson(dir.bytes());
      let isNotNeededPackage: boolean;
      if (fields !== null) {
        const bufs = jsonAsObject(fields);
        const bufs2: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
        isNotNeededPackage = bufs2.some(x => isText(x[0].bytes(), "typings") && jsonEq(x[1], { kind: JsonKind.Null }));
      } else {
        isNotNeededPackage = false;
      }
      const normalized = pinned(join(letters("/"), name.bytes()));
      const baseFileName = getBaseFileName(typescriptPath(normalized.bytes()));
      if (!isNotNeededPackage && !startsWithText(baseFileName, ".")) packages.push(Buf.of(baseFileName));
    }
  }
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const name of types.all()) {
    const names: Lasting<Pinned<Buf>[]> = isText(name.bytes(), "*") ? packages.all() : [name];
    for (const name of names) if (!vec.all().some(other => isSame(other.bytes(), name.bytes()))) vec.push(name.clone());
  }
  return vec.moved();
}

/**
 * `GetPathComponents` of an absolute path: the root, then the names. The root is empty, or a
 * drive: `/c:/a` is `c:/a` to TypeScript.
 */
function componentsOfPath(path: Bytes): Vec<Bytes> {
  const iterator = split(path, letters("/"));
  const parts = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (next.length === 0) continue;
    parts.push(next);
  }
  const startsWithDrive =
    parts.length > 0 && holdsFor(parts.room[0], first => first.length === 2 && first[1] === ch(":") && isAsciiLetter(first[0]));
  if (!startsWithDrive) parts.insert(0, NOTHING);
  return parts.moved();
}

/** `computeCommonSourceDirectoryOfFilenames`. `null`: the files have nothing in common, not even the drive. */
function commonDirectoryOf(files: Lasting<Bytes[]>, currentDirectory: Bytes, isCaseSensitive: boolean): Pinned<Buf> | null {
  // "Can happen when all input files are .d.ts files"
  if (files.length === 0) return Buf.of(currentDirectory);
  const first = files[0];
  const rest = subarray(files, 1);
  const common = pinned(directory(first));
  for (const file of rest) {
    const parts = pinned(directory(file));
    const all = common.all();
    const bytess = parts.all();
    const count = Math.min(all.length, bytess.length);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const a = all[i];
      const b = bytess[i];
      if (!isSamePath(a, b, isCaseSensitive)) break;
      count2++;
    }
    if (count2 === 0) return null;
    common.truncate(count2);
  }
  const all = pinned(new Buf());
  let isFirst = true;
  for (const item of common.all()) {
    if (!isFirst) all.push(ch("/"));
    isFirst = false;
    all.add(item);
  }
  return join(letters("/"), all.bytes());
}

function directory(file: Bytes): Vec<Bytes> {
  "use inline";
  const parts = pinned(componentsOfPath(file));
  if (parts.length > 0) parts.pop();
  return parts.moved();
}

/** `FileIncludeReason` */
export const enum IncludeReasonKind {
  /** `fileIncludeKindRootFile`: the index in `FileNames()`. */
  RootFile,
  /** `fileIncludeKindLibFile`: the entry of `lib`. `null`: it is the default library. */
  LibFile,
  /** `fileIncludeKindAutomaticTypeDirectiveFile`: `typeReference` and `packageId.String()`. */
  AutomaticTypeDirectiveFile,
  /** The kinds for which `isReferencedFile` is true. */
  Reference,
}
export type IncludeReason =
  | { readonly kind: IncludeReasonKind.RootFile; readonly value: usize }
  | { readonly kind: IncludeReasonKind.LibFile; readonly value: Pinned<Buf> | null }
  | { readonly kind: IncludeReasonKind.AutomaticTypeDirectiveFile; readonly first: Pinned<Buf>; readonly second: Pinned<Buf> | null }
  | { readonly kind: IncludeReasonKind.Reference; readonly value: Reference };

/** `referenceFileLocation` */
export class Reference implements Value {
  constructor(
    readonly target: FileId,
    /**
     * The code of the message, in its variant without a package id. `fileIncludeKindImport`: 1393,
     * 1395 for the helpers, 1397 for the JSX runtime. `fileIncludeKindReferenceFile`: 1400.
     * `fileIncludeKindTypeReferenceDirective`: 1402. `fileIncludeKindLibReferenceDirective`: 1405.
     */
    readonly code: u32,
    readonly from: FileId,
    readonly start: u32,
    readonly end: u32,
    /** `packageId.String()` */
    readonly packageId: Pinned<Buf> | null,
    /** `normalizedFilePath` of the task that `parseTask.redirect` has redirected to `target`. */
    readonly redirectedFrom: Pinned<Buf> | null,
  ) {}

  /** `isSynthetic` */
  isSynthetic(): boolean {
    "use inline";
    if (this.code === 1395 || this.code === 1397) return true;
    return false;
  }
}

/** One visit of `collectFiles` to a file. */
export class Visit implements Value {
  constructor(
    public reason: IncludeReason,
    /** `task.normalizedFilePath` */
    readonly name: Inline<Pinned<Buf>>,
    /** How many visits came before it. */
    public order: usize,
  ) {}

  moved(): Visit {
    return new Visit(this.reason, this.name.moved(), this.order);
  }

  become(this: Pinned<Visit>, other: Visit): void {
    this.reason = other.reason;
    this.name.become(other.name);
    this.order = other.order;
  }

  /** `isReferencedFile` */
  isReference(this: Pinned<Visit>): boolean {
    "use inline";
    if (this.reason.kind === IncludeReasonKind.Reference) return true;
    return false;
  }

  /** The location to report it at, if it has one. */
  location(this: Pinned<Visit>): [FileId, u32, u32] | null {
    const reason = this.reason;
    if (reason.kind === IncludeReasonKind.Reference) {
      const it = reason.value;
      if (!it.isSynthetic()) return [it.from, it.start, it.end];
    }
    return null;
  }
}

/**
 * How many times `ForEachDynamicImportOrRequireCall` adds the specifier `u` of a call to
 * `file.Imports()`: once for each `import` and `require` in the text at which `GetNodeAtPosition`
 * finds the call. A token isn't a node to it (`KindFirstNode`), so that covers the call's own
 * tokens, including the specifier, and the comments before and between them.
 */
function timesAmongImports(hir: Pinned<FileInInArena>, calls: Pinned<ExprsByKind>, text: Bytes, u: SpecifierUse): usize {
  const callsOfKind: Lasting<ExprId[]> = u.kind === SpecifierKind.ImportCall ? calls.of(ExprTag.ImportCall) : calls.of(ExprTag.Call);
  let found: [u32, IdList<ExprId>] | null = null;
  for (const item of callsOfKind) {
    const kind = hir.exprs[item].kind;
    let exprId: [ExprId, IdList<ExprId>] | null;
    done: {
      if (kind.kind === ExprKindTag.ImportCall) {
        const args = kind.args;
        const [from, to]: [usize, usize] = args.range();
        const range = args.range();
        const ids = hir.ids;
        const [rangeFrom, rangeTo] = range;
        if (rangeFrom < rangeTo && hir.exprs[exprIdFrom(ids[rangeFrom])].pos === u.pos) {
          exprId = [item, args];
          break done;
        }
      }
      done2: {
        if (kind.kind === ExprKindTag.Call) {
          const call = kind.value;
          const args = hir.calls[call].args;
          const [from, to]: [usize, usize] = args.range();
          const range = args.range();
          const ids = hir.ids;
          const [rangeFrom, rangeTo] = range;
          if (rangeFrom < rangeTo && hir.exprs[exprIdFrom(ids[rangeFrom])].pos === u.pos) {
            exprId = [item, hir.calls[call].args];
            break done2;
          }
        }
        exprId = null;
      }
    }
    if (exprId !== null) {
      found = exprId;
      break;
    }
  }
  const found2 = found;
  if (found2 === null) return 1;
  const [call, args] = found2;
  const spans = Spans.of(hir);
  // `Loc`
  const at = skipTriviaBack(text, startOf(hir, call));
  const end = spans.expr(call);
  let at2: usize = at;
  let times: usize = 0;
  // In JavaScript the `/** */` before a statement are nodes of it (`includeJSDoc`).
  const start = startOf(hir, call);
  if (hir.isJs) {
    const found = hir.stmts.some(item => {
      const kind = item.kind;
      return kind.kind === StmtKindTag.Expr && startOf(hir, kind.value) === start;
    });
    if (found) {
      const more = countAfterJsdoc(cut(text, at2, start));
      times += more;
      at2 = start;
    }
  }
  const range = args.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const item = exprIdFrom(all[i]);
    let isParenthesized2: boolean = !isParenthesized(hir, item);
    if (isParenthesized2) {
      switch (hir.exprs[item].kind.kind) {
        case ExprKindTag.Missing:
        case ExprKindTag.Ident:
        case ExprKindTag.PrivateIdentifier:
        case ExprKindTag.This:
        case ExprKindTag.Super:
        case ExprKindTag.Null:
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Number:
        case ExprKindTag.String:
        case ExprKindTag.BigInt:
        case ExprKindTag.Regex:
          isParenthesized2 = true;
          break;
        default:
          isParenthesized2 = false;
      }
    }
    if (isParenthesized2) continue;
    const fromSkipTriviaBack = skipTriviaBack(text, startOf(hir, item));
    const toExpr = spans.expr(item);
    const more = pinned(findImportOrRequire(cut(text, at2, Math.max(fromSkipTriviaBack, at2)))).length;
    times += more;
    at2 = Math.max(toExpr, at2);
  }
  return Math.max(times + pinned(findImportOrRequire(cut(text, at2, Math.max(end, at2)))).length, 1);
}

/**
 * Counts `findImportOrRequire` in `trivia`, after the last `/** * /` in it. `withJSDoc`: a `JSDoc`
 * begins where the one before it ends, and the first one where its host begins.
 */
function countAfterJsdoc(trivia: Bytes): usize {
  // `isShebangTrivia`
  let at: usize = startsWithText(trivia, "#!") ? (indexOfAny(trivia, letters("\n\r")) ?? trivia.length) : 0;
  let endOfJsdoc: usize = 0;
  for (;;) {
    const next = indexOfCharUsize(cut(trivia, at), ch("/"));
    if (next === null) break;
    at += next;
    const rest = cut(trivia, at);
    let end: usize;
    if (1 < rest.length && rest[1] === ch("/")) {
      end = indexOfAny(rest, letters("\n\r")) ?? rest.length;
    } else {
      const index = indexOf(cut(rest, Math.min(2, rest.length)), letters("*/"));
      end = index !== null ? index + 4 : rest.length;
    }
    at += Math.max(end, 1);
    // `/**/` isn't a JSDoc comment.
    if (startsWithText(rest, "/**") && end > 4) endOfJsdoc = at;
  }
  return pinned(findImportOrRequire(cut(trivia, endOfJsdoc))).length;
}

/** The matches of `findImportOrRequire` in `text`: the start and end of each word. */
function findImportOrRequire(text: Bytes): Vec<[usize, usize]> {
  const words = pinned(new Vec<[usize, usize]>());
  let index: usize = 0;
  for (;;) {
    const indexOfAny2 = indexOfAny(cut(text, index), letters("ir"));
    if (indexOfAny2 === null) break;
    const at = index + indexOfAny2;
    const word = text[at] === ch("i") ? letters("import") : letters("require");
    if (startsWith(cut(text, at), word)) {
      words.push([at, at + word.length]);
      index = at + word.length;
    } else {
      index = at + 1;
    }
  }
  return words.moved();
}

/** The end of the string literal that starts at `start`. */
function endOfStringLiteral(text: Bytes, start: u32): u32 {
  if (start >= text.length) return start;
  const quote = text[start];
  let at: usize = start + 1;
  for (;;) {
    if (at >= text.length) break;
    const c = text[at];
    at++;
    if (c === ch("\\")) {
      at++;
    } else {
      if (c === 10) return ((at >>> 0) - 1) >>> 0;
      if (c === quote) break;
    }
  }
  return Math.min(at, text.length) >>> 0;
}

/** `getModeForUsageLocation`. `defaultMode`: that of the file that contains the use. */
export function modeForUsageLocation(options: Pinned<Options>, defaultMode: ResolutionMode, u: SpecifierUse): ResolutionMode {
  const kind = u.kind;
  if (u.mode !== ResolutionMode.None) return u.mode;
  if (!options.importSyntaxAffectsModuleResolution()) return ResolutionMode.None;
  switch (kind) {
    case SpecifierKind.Require:
    case SpecifierKind.RequireCall:
      // `getEmitSyntaxForUsageLocationWorker`: the argument of `require()` is resolved as
      // CommonJS, whatever the file is emitted as.
      return ResolutionMode.Require;
    case SpecifierKind.ImportCall:
      return options.importCallMode(defaultMode);
  }
  return defaultMode;
}

/**
 * `GetImpliedNodeFormatForEmitWorker` over `loadSourceFileMetaData`: the format the file at `path`
 * is emitted as under `module: emitModuleKind`, if its name or its package determines that. The
 * meta data depend on the options of the program, which are those of `resolver`. The module kind
 * is that of the project the file belongs to (`getCompilerOptionsForFile`).
 */
function impliedNodeFormatForEmit(resolver: Pinned<Resolver>, path: Bytes, isLib: boolean, emitModuleKind: ModuleKind): ResolutionMode {
  const byExtension = formatByExtension(path);
  // `parseTask.load`: `SourceFileMetaData{ImpliedNodeFormat: ResolutionModeCommonJS}`
  if (isLib) {
    if (moduleKindIsNode(emitModuleKind) || byExtension === ResolutionMode.Require) return ResolutionMode.Require;
    return ResolutionMode.None;
  }
  if (byExtension !== ResolutionMode.None || !fileExtensionIsOneOf(path, IMPLIED_NODE_FORMAT_FOR_EMIT_TABLE)) return byExtension;
  // `PackageJsonType`
  const packageJsonType =
    resolver.options.resolvesLikeNode || contains(path, letters("/node_modules/")) ? resolver.packageType(path) : ResolutionMode.None;
  if (moduleKindIsNode(emitModuleKind) && packageJsonType !== ResolutionMode.Import) return ResolutionMode.Require;
  return packageJsonType;
}

/** `ResolvedModule.Extension`, as far as `GetResolutionDiagnostic` distinguishes extensions. */
const enum Extension {
  /** `.ts`, `.mts`, `.cts`, and the declaration files of these. */
  Ts,
  Tsx,
  Jsx,
  /** `.js`, `.mjs`, `.cjs` */
  Js,
  Json,
  /** `.d.css.ts` and the like. */
  Arbitrary,
}

function extensionOf(host: DynHost, resolved: Pinned<ResolvedModule>): Extension {
  const path = resolved.fileName;
  if (isJavascriptFile(host, path)) {
    if (endsWithText(path, ".jsx")) return Extension.Jsx;
    return Extension.Js;
  }
  if (resolved.hasArbitraryExtension) return Extension.Arbitrary;
  if (endsWithText(path, ".tsx") && !resolved.isProjectReferenceRedirect) return Extension.Tsx;
  if (endsWithText(path, ".json")) return Extension.Json;
  return Extension.Ts;
}

/** `GetResolutionDiagnostic`: the code of the message. `file`: the importing file. */
function getResolutionDiagnostic(options: Pinned<Options>, extension: Extension, file: Pinned<FileInInArena>): u32 | null {
  switch (extension) {
    case Extension.Ts:
      return null;
    case Extension.Tsx:
      return options.jsx === JsxEmit.None ? 6142 : null;
    case Extension.Jsx: {
      if (options.jsx === JsxEmit.None) return 6142;
      const isAllowed = options.allowJs || !options.specifiesNoImplicitAny;
      return !isAllowed ? 7016 : null;
    }
    case Extension.Js: {
      const isAllowed = options.allowJs || !options.specifiesNoImplicitAny;
      return !isAllowed ? 7016 : null;
    }
    case Extension.Json:
      return !options.resolveJsonModule ? 7042 : null;
    default: {
      const isDeclarationFile = file.kind === FileKind.Declaration;
      return !isDeclarationFile && !options.allowArbitraryExtensions ? 6263 : null;
    }
  }
}

/**
 * `resolveImportsAndModuleAugmentations`: with `importHelpers`, a file that can be emitted with
 * helpers imports `tslib`.
 */
function importsHelpers(options: Pinned<Options>, hir: Pinned<FileInInArena>): boolean {
  "use inline";
  // A JSON file is bound as a module, and has no `ExternalModuleIndicator`.
  const isExternalModule = hir.hasModuleSyntax && hir.kind !== FileKind.Json;
  return options.importHelpers && (hir.isJs || (hir.kind !== FileKind.Declaration && (options.isolatedModules || isExternalModule)));
}

/**
 * `addRootFileTask`: the file that's read for the root file `root`, or else the error. `Ok(None)`:
 * a declaration file that hasn't been built.
 */
function rootFileName(host: DynHost, options: Pinned<Options>, root: Bytes): Pinned<Buf> | null | ThrownU32 {
  const found = referencedFile(host, options, root, NOTHING);
  if (found instanceof ThrownU32) return found;
  const output = options.parseFileRedirect(found.bytes());
  return output !== null ? (host.isFile(output) ? pinned(Buf.of(output)) : null) : found;
}

/** `GetNormalizedAbsolutePathWithoutRoot`. `c:/a` is `/c:/a` here. */
function withoutRoot(path: Bytes): Bytes {
  "use inline";
  if (path.length >= 3 && path[0] === ch("/") && path[2] === ch(":")) {
    const drive = path[1];
    const rest = cut(path, 3);
    if (isAsciiLetter(drive)) return rest;
  }
  return path;
}

/** The parts of a program that the `includeProcessor` reads. */
export class Included implements Value {
  constructor(
    readonly host: DynHost,
    readonly options: Pinned<Options>,
    readonly atoms: Pinned<Interner>,
    readonly modules: Lasting<ModuleCell[]>,
    readonly byPath: Pinned<ByPath>,
    /** The names of the root files. */
    readonly roots: Lasting<Pinned<Buf>[]>,
    /**
     * The files of `rootTasks`: the libraries up to `libsEnd`, the root files up to `rootsEnd`,
     * then what the automatic type directives resolve to.
     */
    readonly starts: Lasting<FileId[]>,
    readonly libsEnd: usize,
    readonly rootsEnd: usize,
    /** For each of those root files, its index in `roots`. */
    readonly rootOfStart: Lasting<u32[]>,
    /**
     * The keys of `redirectAndFileFormat` that `createDiagnosticExplainingFile` has stored: a file
     * name for each path.
     */
    readonly explainedInDiagnostics: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /**
     * The span of each entry of `files` and of `include` in the configuration file, which is
     * parsed once for all of them. `null`: it can't be parsed.
     */
    public topElementsInConfiguration:
      | [Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>, Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>]
      | null
      | undefined,
    /**
     * `getMatchedFileSpec` for every path at once: maps a path to the first of
     * `Options.fileSpecs` that has it.
     */
    public fileSpecByPath: Pinned<HashMapHashMap<Cow<Bytes, Pinned<Buf>>, Bytes, typeof OfCowU8s>> | null,
  ) {}

  /**
   * `referenceFileLocation` of each reference in `file` to a file of the program, with
   * `task.normalizedFilePath`, in the order of `parseTask.subTasks`. Only a reference to a file
   * in `isRequested` gets its package id.
   */
  referencesIn(
    this: Pinned<Included>,
    given: [Pinned<Resolver>, SmallMemo<usize, Pinned<Resolver>, typeof OfUsize>],
    file: FileId,
    isRequested: Lasting<boolean[]>,
  ): Vec<[Reference, Pinned<Buf>]> {
    const [programResolver, projectResolvers] = given;
    const { host, options: programOptions, atoms, byPath } = this;
    const module = this.modules[file];
    const hir = module.trees().hir;
    const text = cowDeref_U8s(hir.text);
    const [resolver, from] = resolverOfGovernedModule(projectResolvers, programResolver, module.module.module);
    const options = resolver.options;
    const references = pinned(new Vec<[Reference, Pinned<Buf>]>());
    // They are processed by kind: paths, then types, then libraries.
    for (const currentKind of REFERENCES_IN_TABLE) {
      const list = hir.references;
      const all: Lasting<[ReferenceKind, u32, u32, ResolutionMode][]> = list !== null ? list.all() : [];
      for (const [kind, value, pos, mode] of all) {
        // `noResolve`: only library references are still processed.
        if (kind !== currentKind || (programOptions.noResolve && kind !== ReferenceKind.Lib)) continue;
        const referenceText = atoms.bytes(value);
        const end = (pos + (referenceText.length >>> 0)) >>> 0;
        let redirectedFrom: Pinned<Buf> | null = null;
        let name: Pinned<Buf> | null;
        let code: u32;
        switch (kind) {
          case ReferenceKind.Path: {
            const referencePath = pinned(referencedPath(referenceText, module.module.module.path.pretty));
            const file = referencedFile(host, programOptions, referencePath.bytes(), module.module.module.path.pretty);
            const found: Pinned<Buf> | null = file instanceof ThrownU32 ? null : file;
            if (found !== null) {
              const output = programOptions.parseFileRedirect(found.bytes());
              if (output !== null) {
                redirectedFrom = found;
                name = host.isFile(output) ? Buf.of(output) : null;
              } else {
                name = found;
              }
            } else {
              name = null;
            }
            code = 1400;
            break;
          }
          case ReferenceKind.Types: {
            // `getModeForTypeReferenceDirectiveInFile`
            const mode2 = mode === ResolutionMode.None ? module.module.module.impliedFormat : mode;
            const found = resolver.resolveTypeReferenceAndId(referenceText, from, mode2, null);
            name = found !== null ? found[0] : null;
            code = 1402;
            break;
          }
          default: {
            if (programOptions.noLib) {
              name = null;
              code = 1405;
              break;
            }
            const lib = referencedLib(host, programOptions, referenceText);
            const found: Pinned<Buf> | null = lib !== null ? libPath(programResolver, programOptions, lib.bytes()) : null;
            name = found;
            code = 1405;
            break;
          }
        }
        // `getReferencedLocation`: only that of an import has a `packageId`.
        if (name !== null) {
          const packageId: Pinned<Buf> | null = null as Pinned<Buf> | null;
          const target = byPath.get(name.bytes());
          if (target !== null) {
            const reference: Reference = new Reference(target, code, /* from */ file, /* start */ pos, end, packageId, redirectedFrom);
            references.push([reference, name]);
          }
        }
      }
    }
    // `resolveImportsAndModuleAugmentations`: the synthetic imports come first.
    const specifiers = pinned(new Vec<[u32, ResolutionMode, u32, u32, u32]>());
    if (importsHelpers(options, hir)) specifiers.push([tslib, module.module.module.defaultMode, 1395, 0, 0]);
    if (isJsxFileName(module.module.module.path.pretty)) {
      const runtime = jsxRuntimeOf(options, hir, atoms);
      if (runtime !== null) specifiers.push([atoms.intern(runtime.bytes()), module.module.module.defaultMode, 1397, 0, 0]);
    }
    // `file.Imports()`: the specifiers of statements, then those of `import()`, the call and the type.
    const uses = pinned(vecCopied(hir.specifierUses));
    const visited = pinned(new Vec<[u32, u32, boolean]>());
    moduleReferences(hir, visited);
    uses.retain(u => isAmongImports(visited.all(), atoms, u));
    sharedSortByKey(uses.all(), (u: SpecifierUse): [boolean, u32] => [specifierKindIsDynamic(u.kind), u.pos], boolAndU32CmpOrd2);
    const calls: Pinned<ExprsByKind> | null = uses.all().some(x => specifierKindIsCall(x.kind)) ? ExprsByKind.new(hir, null) : null;
    for (const u of uses.all()) {
      const mode = modeForUsageLocation(options, module.module.module.defaultMode, u);
      const end = endOfStringLiteral(text, u.pos);
      const times: Pinned<ExprsByKind> | null = calls !== null && specifierKindIsCall(u.kind) ? calls : null;
      const times2 = times !== null ? timesAmongImports(hir, times, text, u) : 1;
      const { spec: x, pos: x2 } = u;
      for (let i = 0; i < times2; i++) specifiers.push([x, mode, 1393, x2, end]);
    }
    const resolutionModes = specifiers.all();
    for (const [spec, mode, code, start, end] of resolutionModes) {
      const target = module.module.module.imports.get_2([spec, mode]);
      if (target === null) continue;
      // Use the file's own name unless the target is in `isRequested`.
      const requestedResolution = isRequested[target] ? resolver.resolveModuleNameWithPackageId(atoms.bytes(spec), from, mode) : undefined;
      const resolvedModule: [Pinned<ResolvedModule>, Pinned<Buf> | null] | null =
        requestedResolution !== undefined ? requestedResolution : null;
      if (resolvedModule !== null) {
        const [found, id] = resolvedModule;
        // The reason belongs to `redirectedParseTask`.
        const redirect = programOptions.parseFileRedirect(found.fileName);
        const name = pinned(Buf.of(redirect ?? found.fileName));
        const redirectedFrom: Pinned<Buf> | null = redirect !== null ? Buf.of(found.fileName) : null;
        const target = byPath.get(name.bytes());
        if (target !== null) {
          const reference: Reference = new Reference(target, code, /* from */ file, start, end, /* packageId */ id, redirectedFrom);
          references.push([reference, name]);
        }
      } else {
        const name = pinned(Buf.of(this.modules[target].module.module.path.pretty));
        const packageId: Pinned<Buf> | null = null as Pinned<Buf> | null;
        const redirectedFrom: Pinned<Buf> | null = null as Pinned<Buf> | null;
        const byPathTarget = byPath.get(name.bytes());
        if (byPathTarget !== null) {
          const reference: Reference = new Reference(byPathTarget, code, /* from */ file, start, end, packageId, redirectedFrom);
          references.push([reference, name]);
        }
      }
    }
    return references.moved();
  }

  /**
   * `fileIncludeReasons` of the files in `isRequested`, indexed by file. `collectFiles` adds a task's
   * reason every time it reaches the task, even if it has already visited the file. Both lists
   * have one more entry after the files, for the root files that aren't found, which have a task
   * too.
   */
  visits(this: Pinned<Included>, resolver: Pinned<Resolver>, isRequested: Lasting<boolean[]>): Vec<Pinned<Records<Visit>>> {
    return this.visitsFrom(resolver, isRequested, null);
  }

  /** `visits`. `isWalkedFrom`: the only files whose `rootTasks` count, listed like `isRequested`. `null`: all do. */
  visitsFrom(
    this: Pinned<Included>,
    resolver: Pinned<Resolver>,
    isRequested: Lasting<boolean[]>,
    isWalkedFrom: Lasting<boolean[]> | null,
  ): Vec<Pinned<Records<Visit>>> {
    const projectResolvers = newProjectResolvers();
    const { host, options } = this;
    const modules = this.modules;
    const starts = this.starts;
    const noFile = modules.length;
    const end = modules.length + 1;
    const visits = pinned(new Vec<Pinned<Records<Visit>>>());
    visits.reserve(end);
    for (let i = 0; i < end; i++) visits.push(new Records<Visit>());
    let order: usize = 0;
    // `rootTasks`: the root files, the libraries, what the automatic type directives resolve to.
    const at = this.libsEnd;
    const libs = subarray(starts, 0, at);
    const rest = subarray(starts, at);
    const at2 = this.rootsEnd - this.libsEnd;
    const roots = subarray(rest, 0, at2);
    const automatic = subarray(rest, at2);
    const tasks = pinned(new Vec<[u32, [IncludeReason, Pinned<Buf>] | null]>());
    const rootOfStart = this.rootOfStart;
    const count = Math.min(roots.length, rootOfStart.length);
    const vec: Pinned<Vec<[FileId, u32]>> = new Vec<[u32, u32]>();
    vec.reserve(count);
    for (let i = 0; i < count; i++) vec.push([roots[i], rootOfStart[i]]);
    let found = vec.all();
    const roots2 = this.roots;
    for (let index = 0; index < roots2.length; index++) {
      const root = roots2[index];
      const left = found;
      let fileId: [FileId, u32] | null;
      if (left.length > 0 && left[0][1] === index) {
        found = subarray(left, 1);
        fileId = left[0];
      } else {
        fileId = null;
      }
      const start = fileId !== null ? fileId[0] : null;
      let name: Pinned<Buf> | null;
      if (start !== null && !isRequested[start]) {
        name = null;
      } else if (start !== null) {
        const fileName = rootFileName(host, options, root.bytes());
        const result = fileName instanceof ThrownU32 ? undefined : fileName;
        name = result !== undefined ? result : null;
      } else {
        if (start === null && !isRequested[noFile]) continue;
        name = rootFileName(host, options, root.bytes()) instanceof ThrownU32 ? root.clone() : null;
      }
      const reason: [IncludeReason, Pinned<Buf>] | null = name !== null ? [{ kind: IncludeReasonKind.RootFile, value: index }, name] : null;
      tasks.push([start ?? noFile, reason]);
    }
    const bufs = options.libs.all();
    let count2 = 0;
    for (const buf of bufs) {
      if (count2 >= libs.length) break;
      const stem = libFileStem(buf.bytes());
      const entry = pinned(concat(letters("lib."), stem, letters(".d.ts")));
      const reason: IncludeReason = { kind: IncludeReasonKind.LibFile, value: options.specifiesLib ? entry : null };
      const path = pinned(libPath(resolver, options, stem));
      const error = unsupportedExtensionOfLib(host, options, path.bytes());
      if (error !== null) continue;
      const i = count2++;
      const start = libs[i];
      tasks.push([start, isRequested[start] ? [reason, path] : null]);
    }
    if (automatic.some(x => isRequested[x])) {
      // `addAutomaticTypeDirectiveTasks`
      const from = pinned(inside(options.baseDir.bytes(), INFERRED_TYPES_CONTAINING_FILE));
      const typeDirectives = automaticTypeDirectives(host, resolver, options).all();
      // Behind them: what the `types` of the governing projects of a build resolve to.
      const vec = pinned(new Vec<[IncludeReason, Pinned<Buf>] | null>());
      for (const typeDirective of typeDirectives) {
        const typeReferenceAndId = resolver.resolveTypeReferenceAndId(typeDirective.bytes(), from.bytes(), ResolutionMode.None, null);
        if (typeReferenceAndId === null) continue;
        const packageId = typeReferenceAndId[2];
        const id: Pinned<Buf> | null = packageId !== null ? packageId.toBytes() : null;
        const includeReason: [IncludeReason, Pinned<Buf>] | null = [
          { kind: IncludeReasonKind.AutomaticTypeDirectiveFile, first: typeDirective, second: id },
          typeReferenceAndId[0],
        ];
        if (includeReason === null) continue;
        vec.push(includeReason);
      }
      const includeReasons = vec.all();
      const count = includeReasons.length;
      const automaticCount = automatic.length;
      for (let i = 0; i < automaticCount; i++) tasks.push([automatic[i], i < count ? includeReasons[i] : null]);
    } else {
      for (const item of automatic) tasks.push([item, null]);
    }
    const seen = pinned(vecOf(filled(modules.length, false)));
    const includeReasons = tasks.all();
    for (const [first, reason] of includeReasons) {
      if (isWalkedFrom !== null && !isWalkedFrom[first]) continue;
      if (reason !== null && isRequested[first]) {
        const [reason2, name] = reason;
        visits.room[first].push(new Visit(reason2, name.moved(), order));
        order++;
      }
      if (first === noFile) continue;
      const stack = pinned(new Vec<[u32, usize, Lasting<[Reference, Pinned<Buf>][]> | null]>());
      const old = seen.room[first];
      seen.room[first] = true;
      if (!old) {
        const edges = modules[first].module.module.edges;
        let references: Lasting<[Reference, Pinned<Buf>][]> | null;
        if (edges.some(x => isRequested[x])) {
          const referencesIn = this.referencesIn([resolver, projectResolvers], first, isRequested).all();
          references = vecOf(referencesIn).all();
        } else {
          references = null;
        }
        stack.push([first, 0, references]);
      }
      for (;;) {
        const last = stack.length - 1;
        if (stack.length === 0) break;
        const edges = modules[stack.room[last][0]].module.module.edges;
        const at = stack.room[last][1];
        const edge = at < edges.length ? edges[at] : null;
        // `subTasks` has a task for each reference. The reason of one that repeats an earlier
        // reference of the file is added when the traversal gets to it.
        for (;;) {
          const references = stack.room[last][2];
          if (references === null) break;
          const stackReferences = stack.room[last][2]!;
          if (stackReferences.length === 0) break;
          const next = stackReferences[0][0];
          const target = next.target;
          const isRepeated = subarray(edges, 0, stack.room[last][1]).includes(target);
          if (!isRepeated && edge !== next.target) break;
          const left = stack.room[last][2]!;
          if (left.length > 0) stack.room[last] = [stack.room[last][0], stack.room[last][1], subarray(left, 1)];
          if (left.length > 0) {
            const reference = left[0][0];
            const name = left[0][1];
            if (isRequested[reference.target]) {
              const file = reference.target;
              const reason: IncludeReason = { kind: IncludeReasonKind.Reference, value: reference };
              visits.room[file].push(new Visit(reason, name.moved(), order));
              order++;
            }
          }
          if (!isRepeated) break;
        }
        if (edge === null) {
          if (stack.length > 0) stack.pop();
          continue;
        }
        stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1, stack.room[last][2]];
        const old = seen.room[edge];
        seen.room[edge] = true;
        if (!old) {
          const edges = modules[edge].module.module.edges;
          let references: Lasting<[Reference, Pinned<Buf>][]> | null;
          if (edges.some(x => isRequested[x])) {
            const referencesIn = this.referencesIn([resolver, projectResolvers], edge, isRequested).all();
            references = vecOf(referencesIn).all();
          } else {
            references = null;
          }
          stack.push([edge, 0, references]);
        }
      }
    }
    return visits.moved();
  }

  /** `GetEmitScriptTarget().String()` */
  emitScriptTarget(this: Pinned<Included>): Buf {
    const target2 = this.options.target;
    const target = target2 === ScriptTarget.None ? ScriptTarget.ES2025 : target2;
    const name = pinned(new Buf());
    name.addText(formatted(f => scriptTargetFmt(target, f)));
    return name.moved();
  }

  /** `computeDiagnostic`: the code and the arguments of the message for a reason. */
  reasonMessage(this: Pinned<Included>, visit: Pinned<Visit>, toFileName: (a: Bytes) => Pinned<Buf>): [u32, Pinned<Vec<Pinned<Buf>>>] {
    const options = this.options;
    const usesWildcard = usesWildcardTypes(options);
    const reason = visit.reason;
    switch (reason.kind) {
      case IncludeReasonKind.RootFile: {
        const index = reason.value;
        return rootFileReason(this, this.roots[index].bytes(), toFileName);
      }
      case IncludeReasonKind.LibFile:
        if (reason.value !== null) {
          const entry = reason.value;
          return [1422, vecOf<Pinned<Buf>>([entry.clone()])];
        }
        if (reason.value === null) return [1425, vecOf<Pinned<Buf>>([this.emitScriptTarget()])];
        unreachable();
      case IncludeReasonKind.AutomaticTypeDirectiveFile: {
        const { first: name, second: id } = reason;
        const code = usesWildcard ? 1420 : 1417;
        const args = pinned(vecOf<Pinned<Buf>>([name.clone()]));
        if (id !== null) args.push(id.clone());
        return [(code + bitOf(id !== null)) >>> 0, args];
      }
      case IncludeReasonKind.Reference: {
        const it = reason.value;
        const from = this.modules[it.from];
        const hir = from.trees().hir;
        // `referenceFileLocation.text`
        let locationText: Pinned<Buf>;
        if (it.code === 1395) {
          locationText = Buf.ofText('"tslib"');
        } else if (it.code === 1397) {
          const runtime = jsxRuntimeOf(options, hir, this.atoms);
          locationText = concat(letters('"'), (runtime ?? pinned(new Buf())).bytes(), letters('"'));
        } else {
          const all = cowDeref_U8s(hir.text);
          locationText = Buf.of(it.start <= it.end && it.end <= all.length ? cut(all, it.start, it.end) : NOTHING);
        }
        const code = it.code;
        const args = pinned(vecOf<Pinned<Buf>>([locationText, toFileName(from.module.module.path.pretty)]));
        const id = it.packageId;
        if (id !== null) args.push(id.clone());
        return [(code + bitOf(id !== null)) >>> 0, args];
      }
    }
  }

  /**
   * `getMatchedFileSpec`: the first entry of `files` that refers to the file at `path`, as
   * written. Its callers treat `""` as no match.
   */
  matchedFileSpec(this: Pinned<Included>, path: Bytes): Bytes | null {
    const isCaseSensitive = this.host.isCaseSensitive();
    if (this.fileSpecByPath === null) {
      const byPath = pinned(HashMapHashMap.default2<Cow<Bytes, Pinned<Buf>>, Bytes, typeof OfCowU8s>(OfCowU8s));
      const all = this.options.fileSpecs.all();
      for (const [text, path] of all) {
        byPath.findOrInsertWith(toPath(path.bytes(), isCaseSensitive), () => text.bytes());
      }
      this.fileSpecByPath = byPath;
    }
    const byPath = this.fileSpecByPath;
    const k = toPath(path, isCaseSensitive);
    const state = fxBuildHasherBuildHasher();
    const all = cowDeref_U8s(k);
    state.writeUsize(all.length);
    state.write(all);
    const byPathIsSame = byPath.rows.places.find(state.finish(), i => isSame(cowDeref_U8s(byPath.rows.keys.room[i]), cowDeref_U8s(k)));
    const spec = byPathIsSame !== null ? byPath.rows.values.room[byPathIsSame] : null;
    return spec !== null && spec.length !== 0 ? spec : null;
  }

  /** `toRelatedInfo` */
  relatedInfo(this: Pinned<Included>, visit: Pinned<Visit>): [FileId, u32, u32, u32] | null {
    const options = this.options;
    const reason = visit.reason;
    switch (reason.kind) {
      case IncludeReasonKind.Reference: {
        const it = reason.value;
        const location = visit.location();
        if (location === null) return null;
        const [file, start, end] = location;
        let code: u32;
        switch (it.code) {
          case 1400:
            code = 1401;
            break;
          case 1402:
            code = 1404;
            break;
          case 1405:
            code = 1406;
            break;
          default:
            code = 1399;
        }
        return [file, start, end, code];
      }
    }
    if (options.configPath.length === 0) return null;
    switch (reason.kind) {
      case IncludeReasonKind.RootFile: {
        const index = reason.value;
        const bufs = rootFileReason(this, this.roots[index].bytes(), a => {
          return displayedFileName(a);
        });
        if (bufs[0] === 1409) {
          const args = bufs[1];
          const f = (list: usize, spec: Bytes, code: u32): [FileId, u32, u32, u32] | null => {
            if (this.topElementsInConfiguration === undefined) {
              this.topElementsInConfiguration = undefined as
                | [
                    Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>,
                    Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>,
                  ]
                | null
                | undefined;
              let spans:
                | [
                    Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>,
                    Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>,
                  ]
                | null = null as
                | [
                    Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>,
                    Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>,
                  ]
                | null;
              const f = (then: (a: Pinned<TsConfigSourceFile>) => void): true | null => {
                const text = this.host.read(options.configPath.bytes());
                if (text === null) return null;
                using session = pinned(Session.new());
                const parse = TsConfigSourceFile.parse(this.host, session, text);
                if (parse === null) return null;
                then(parse);
                return true;
              };
              f(file => {
                spans = [spansOfTopElements(file, letters("files")), spansOfTopElements(file, letters("include"))];
              });
              this.topElementsInConfiguration = spans;
            }
            const spans = defined(this.topElementsInConfiguration);
            if (spans === null) return null;
            const placesIsSame = at2(spans, list).lookUpBytes(spec);
            if (placesIsSame === undefined) return null;
            const [start, end] = placesIsSame;
            return [IN_CONFIGURATION, start, end, code];
          };
          return f(0, args.room[0].bytes(), 1410);
        }
        if (bufs[0] === 1407) {
          const args = bufs[1];
          const f = (list: usize, spec: Bytes, code: u32): [FileId, u32, u32, u32] | null => {
            if (this.topElementsInConfiguration === undefined) {
              this.topElementsInConfiguration = undefined as
                | [
                    Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>,
                    Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>,
                  ]
                | null
                | undefined;
              let spans:
                | [
                    Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>,
                    Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>,
                  ]
                | null = null as
                | [
                    Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>,
                    Pinned<HashMapHashMap<Pinned<Buf>, [u32, u32], typeof OfBuf>>,
                  ]
                | null;
              const f = (then: (a: Pinned<TsConfigSourceFile>) => void): true | null => {
                const text = this.host.read(options.configPath.bytes());
                if (text === null) return null;
                using session = pinned(Session.new());
                const parse = TsConfigSourceFile.parse(this.host, session, text);
                if (parse === null) return null;
                then(parse);
                return true;
              };
              f(file => {
                spans = [spansOfTopElements(file, letters("files")), spansOfTopElements(file, letters("include"))];
              });
              this.topElementsInConfiguration = spans;
            }
            const spans = defined(this.topElementsInConfiguration);
            if (spans === null) return null;
            const placesIsSame = at2(spans, list).lookUpBytes(spec);
            if (placesIsSame === undefined) return null;
            const [start, end] = placesIsSame;
            return [IN_CONFIGURATION, start, end, code];
          };
          return f(1, args.room[0].bytes(), 1408);
        }
        return null;
      }
      case IncludeReasonKind.AutomaticTypeDirectiveFile: {
        const name = reason.first;
        const configLocation: ConfigLocation = {
          kind: ConfigLocationKind.Element,
          first: letters("types"),
          second: pinned(name.clone()),
        };
        let fileId: [FileId, u32, u32, u32] | null | undefined;
        if (!usesWildcardTypes(options)) {
          const f = (configLocation: ConfigLocation, code: u32): [FileId, u32, u32, u32] | null => {
            let span: [u32, u32] | null = null as [u32, u32] | null;
            const f2 = (then: (a: Pinned<TsConfigSourceFile>) => void): true | null => {
              const text = this.host.read(options.configPath.bytes());
              if (text === null) return null;
              using session = pinned(Session.new());
              const parse = TsConfigSourceFile.parse(this.host, session, text);
              if (parse === null) return null;
              then(parse);
              return true;
            };
            f2(file => {
              span = Problem.new(code, [], cloneConfigLocation(configLocation)).spanIn(file);
            });
            const x = span;
            if (x === null) return null;
            const [start, end] = x;
            return [IN_CONFIGURATION, start, end, code];
          };
          fileId = f(configLocation, 1419);
        } else {
          fileId = undefined;
        }
        if (fileId === undefined) return null;
        return fileId;
      }
      case IncludeReasonKind.LibFile:
        if (reason.value !== null) {
          const entry = reason.value;
          const f = (configLocation: ConfigLocation, code: u32): [FileId, u32, u32, u32] | null => {
            let span: [u32, u32] | null = null as [u32, u32] | null;
            const f2 = (then: (a: Pinned<TsConfigSourceFile>) => void): true | null => {
              const text = this.host.read(options.configPath.bytes());
              if (text === null) return null;
              using session = pinned(Session.new());
              const parse = TsConfigSourceFile.parse(this.host, session, text);
              if (parse === null) return null;
              then(parse);
              return true;
            };
            f2(file => {
              span = Problem.new(code, [], cloneConfigLocation(configLocation)).spanIn(file);
            });
            const x = span;
            if (x === null) return null;
            const [start, end] = x;
            return [IN_CONFIGURATION, start, end, code];
          };
          return f({ kind: ConfigLocationKind.Element, first: letters("lib"), second: pinned(entry.clone()) }, 1423);
        }
        if (reason.value === null) {
          const f = (configLocation: ConfigLocation, code: u32): [FileId, u32, u32, u32] | null => {
            let span: [u32, u32] | null = null as [u32, u32] | null;
            const f2 = (then: (a: Pinned<TsConfigSourceFile>) => void): true | null => {
              const text = this.host.read(options.configPath.bytes());
              if (text === null) return null;
              using session = pinned(Session.new());
              const parse = TsConfigSourceFile.parse(this.host, session, text);
              if (parse === null) return null;
              then(parse);
              return true;
            };
            f2(file => {
              span = Problem.new(code, [], cloneConfigLocation(configLocation)).spanIn(file);
            });
            const x = span;
            if (x === null) return null;
            const [start, end] = x;
            return [IN_CONFIGURATION, start, end, code];
          };
          return f({ kind: ConfigLocationKind.Element, first: letters("target"), second: this.emitScriptTarget() }, 1426);
        }
        unreachable();
    }
  }

  /**
   * Groups `visits`, which are all to one file, by the path they used:
   * `fileIncludeReasons[path]` for each path. A copy of a package file has its own path.
   */
  withByPath(this: Pinned<Included>, visits: Lasting<Visit[]>): Vec<Pinned<Vec<Pinned<Visit>>>> {
    const isCaseSensitive = this.host.isCaseSensitive();
    const byPath = pinned(new Vec<Pinned<Vec<Pinned<Visit>>>>());
    for (const visit of visits) {
      const byPathVisits = byPath.all().find(item => isSamePath(item.room[0].name.bytes(), visit.name.bytes(), isCaseSensitive)) ?? null;
      if (byPathVisits !== null) byPathVisits.push(visit);
      else byPath.push(vecOf([visit]));
    }
    return byPath.moved();
  }

  /** The `visits` that used the path of the file called `name`. */
  byPathOf(this: Pinned<Included>, visits: Lasting<Visit[]>, name: Bytes): Vec<Pinned<Visit>> {
    const isCaseSensitive = this.host.isCaseSensitive();
    const all = pinned(new Vec<Pinned<Visit>>());
    for (const visit of visits) {
      if (!isSamePath(visit.name.bytes(), name, isCaseSensitive)) continue;
      all.push(visit);
    }
    return all.moved();
  }

  /**
   * `createDiagnosticExplainingFile`: `visits` are the visits by one path, which represents
   * `file`. `because`: `diagnosticReason`.
   */
  explain(
    this: Pinned<Included>,
    resolver: Pinned<Resolver>,
    file: FileId,
    visits: Lasting<Pinned<Visit>[]>,
    because: Pinned<Visit> | null,
    code: u32,
    args: Lasting<Bytes[]>,
  ): [[FileId, u32, u32] | null, Pinned<Problem>] {
    let preferredLocation: Pinned<Visit> | null = because !== null && because.location() !== null ? because : null;
    // `seenReasons`
    const other = because !== null && !visits.some(x => x === because) ? because : null;
    const all: Lasting<Pinned<Visit>[]> = other !== null ? [other] : [];
    const vec = pinned(new Vec<Pinned<Visit>>());
    for (const visit of visits) vec.push(visit);
    for (const item of all) vec.push(item);
    let problem: Pinned<Problem> = Problem.new(code, args, { kind: ConfigLocationKind.Nowhere });
    for (const visit of vec.all()) {
      // `processRelatedInfo`
      if (preferredLocation === null && visit.location() !== null) {
        preferredLocation = visit;
      } else {
        if (!(preferredLocation !== null && preferredLocation === visit)) {
          const relatedInfo = this.relatedInfo(visit);
          if (relatedInfo !== null) problem.related.push(relatedInfo);
        }
      }
    }
    if (preferredLocation === null || vec.length !== 1) {
      problem = problem.with(1, 1430, []);
      for (const visit of vec.all()) {
        const bufs = this.reasonMessage(visit, a => {
          return displayedFileName(a);
        });
        const [code, args] = bufs;
        const argsBufs = args.all();
        const args2 = pinned(new Vec<Bytes>());
        args2.reserve(argsBufs.length);
        for (const argsBuf of argsBufs) args2.push(argsBuf.bytes());
        problem = problem.with(2, code, args2.all());
      }
    }
    const location: [FileId, u32, u32] | null = preferredLocation !== null ? preferredLocation.location() : null;
    if (file >= this.modules.length) return [location, problem];
    const module = this.modules[file];
    const name = visits.length > 0 ? visits[0].name.bytes() : module.module.module.path.pretty;
    const explainRedirectAndImpliedFormat = this.explainRedirectAndImpliedFormat(resolver, module.module.module, name, null).all();
    for (const [code, args] of explainRedirectAndImpliedFormat) {
      const bufs = args.all();
      const args2 = pinned(new Vec<Bytes>());
      args2.reserve(bufs.length);
      for (const buf of bufs) args2.push(buf.bytes());
      problem = problem.with(1, code, args2.all());
    }
    return [location, problem];
  }

  /**
   * `explainRedirectAndImpliedFormat` for the path of `name`, the name of `module` or of a
   * `redirectsFile` whose target is `module`: the code and the arguments of each message.
   * `toRelativeFileName`: `toFileName` of `ExplainFiles`. `null` means the caller is
   * `createDiagnosticExplainingFile`, which keeps names as they are. The result for a path is
   * cached, so it has the names of the first caller. `ExplainFiles` calls last, and only once.
   */
  explainRedirectAndImpliedFormat(
    this: Pinned<Included>,
    resolver: Pinned<Resolver>,
    module: Pinned<Module>,
    name: Bytes,
    toRelativeFileName: ((a: Bytes) => Pinned<Buf>) | null,
  ): Vec<[u32, Pinned<Vec<Pinned<Buf>>>]> {
    const isCaseSensitive = this.host.isCaseSensitive();
    const explained = this.explainedInDiagnostics;
    const isExplained = explained.all().some(x => isSamePath(x.bytes(), name, isCaseSensitive));
    const toFileName =
      toRelativeFileName !== null && !isExplained
        ? toRelativeFileName
        : (a: Bytes): Pinned<Buf> => {
            return displayedFileName(a);
          };
    if (toRelativeFileName === null && !isExplained) explained.push(Buf.of(name));
    const result = pinned(new Vec<[u32, Pinned<Vec<Pinned<Buf>>>]>());
    // `redirectFilesByPath`
    const isRedirectsFile = !isSamePath(name, module.path.pretty, isCaseSensitive);
    if (!isRedirectsFile && atomIsSome(module.projectReferenceSource)) {
      const source = this.atoms.bytes(module.projectReferenceSource);
      result.push([1428, vecOf([toFileName(source)])]);
    }
    if (isRedirectsFile) {
      result.push([1429, vecOf([toFileName(module.path.pretty)])]);
    } else {
      const formatReason = impliedFormatReason(resolver, this.options, module, toFileName);
      if (formatReason !== null) result.push(formatReason);
    }
    return result.moved();
  }

  /**
   * `createDiagnosticExplainingFile` for the `processingDiagnostics` of the tasks that don't
   * read a file. `tasks`: the `diagnosticReason` and the message of each.
   */
  explainTasksWithoutFile(
    this: Pinned<Included>,
    tasks: Lasting<[Pinned<Visit>, Pinned<Problem>][]>,
  ): Vec<[[FileId, u32, u32] | null, Pinned<Problem>]> {
    if (tasks.length === 0) return new Vec<[[u32, u32, u32] | null, Pinned<Problem>]>();
    using resolving = pinned(Session.new());
    const resolver = pinned(Resolver.new(resolving, this.host, this.options));
    const noFile = this.modules.length;
    const all = pinned(new Vec<[[u32, u32, u32] | null, Pinned<Problem>]>());
    all.reserve(tasks.length);
    for (const [because, message] of tasks) {
      const bufs = message.args.all();
      const args = pinned(new Vec<Bytes>());
      args.reserve(bufs.length);
      for (const buf of bufs) args.push(buf.bytes());
      all.push(this.explain(resolver, noFile, [], because, message.code, args.all()));
    }
    return all.moved();
  }

  /**
   * Reports `code`, with the file and the path `arg` as arguments, for each source file that would be emitted and
   * for which `isWrong` returns true. `isWrong`'s second argument is true for a root file.
   */
  explainSourceFiles(
    this: Pinned<Included>,
    code: u32,
    arg: Bytes,
    isWrong: (a: Pinned<Module>, b: boolean) => boolean,
  ): Vec<[[FileId, u32, u32] | null, Pinned<Problem>]> {
    const options = this.options;
    const modules = this.modules;
    const isCaseSensitive = this.host.isCaseSensitive();
    const isRoot = pinned(vecOf(filled(modules.length, false)));
    for (const root of this.roots) {
      const id = this.byPath.get(root.bytes());
      if (id !== null) isRoot.room[id] = true;
    }
    const all = isRoot.all();
    const count = Math.min(modules.length, all.length);
    const isReported = pinned(new Vec<boolean>());
    isReported.reserve(count);
    for (let i = 0; i < count; i++) {
      const module = modules[i];
      isReported.push(sourceFileMayBeEmitted(options, module.module.module, isCaseSensitive) && isWrong(module.module.module, all[i]));
    }
    if (!isReported.all().some(other => other === true)) return new Vec<[[u32, u32, u32] | null, Pinned<Problem>]>();
    isReported.push(false);
    using resolving = pinned(Session.new());
    const resolver = pinned(Resolver.new(resolving, this.host, options));
    const visits = pinned(this.visits(resolver, isReported.all()));
    const visits2 = visits.all();
    const count2 = Math.min(modules.length, visits2.length);
    const vec = pinned(new Vec<[[u32, u32, u32] | null, Pinned<Problem>]>());
    for (let i = 0; i < count2; i++) {
      const module = modules[i];
      const visits = pinned(this.byPathOf(visits2[i].all(), module.module.module.path.pretty));
      if (visits.length === 0) continue;
      const file = i >>> 0;
      vec.push(
        this.explain(resolver, file, visits.all(), null, code, [
          cowDeref_U8s(displayedPath(module.module.module.path.pretty)),
          cowDeref_U8s(displayedPath(arg)),
        ]),
      );
    }
    return vec.moved();
  }

  /** `normalizedFilePath` of the task that `parseTask.redirect` has redirected to the task that `visit` reaches. */
  redirectedFrom(this: Pinned<Included>, visit: Pinned<Visit>): Bytes | null {
    const reason = visit.reason;
    if (reason.kind === IncludeReasonKind.Reference) {
      const reasonRedirectedFrom = reason.value.redirectedFrom;
      return reasonRedirectedFrom !== null ? reasonRedirectedFrom.bytes() : null;
    }
    if (reason.kind === IncludeReasonKind.RootFile) {
      const index = reason.value;
      const root = this.roots[index].bytes();
      return this.options.parseFileRedirect(root) !== null ? root : null;
    }
    return null;
  }

  /**
   * The files that the code of a compile build refers to, directly or through others, with one more entry after the
   * files. The build reads the rest of its project for what they declare for every file, and the program has none of them.
   */
  reachedFromCode(this: Pinned<Included>): Vec<boolean> {
    const count = this.modules.length;
    const pending = pinned(new Vec<u32>());
    for (let item = 0; item < count; item++) {
      const module = this.modules[item];
      if (module.module.module.compiled === null) continue;
      pending.push(item);
    }
    const isReached = pinned(vecOf(filled(this.modules.length + 1, false)));
    while (pending.length > 0) {
      const file = pending.pop();
      const old = isReached.room[file];
      isReached.room[file] = true;
      if (!old) pending.add(this.modules[file].module.module.edges);
    }
    return isReached.moved();
  }

  /**
   * `addProcessingDiagnosticsForFileCasing`, wherever `collectFiles` calls it. `respelled`: the
   * files it reached under more than one spelling of their name. `caseVariants`: the names that differ
   * only in case, where that makes them the names of different files. In a compile build only `reachedFromCode` counts.
   */
  fileCasingErrors(
    this: Pinned<Included>,
    respelled: Lasting<FileId[]>,
    caseVariants: Lasting<Pinned<Vec<[Bytes, FileId]>>[]>,
    isCompileBuild: boolean,
  ): Vec<[[FileId, u32, u32] | null, Pinned<Problem>]> {
    if (respelled.length === 0 && caseVariants.length === 0) return new Vec<[[u32, u32, u32] | null, Pinned<Problem>]>();
    const isRequested = pinned(vecOf(filled(this.modules.length + 1, false)));
    for (const file of respelled) isRequested.room[file] = true;
    for (const part of caseVariants) {
      for (const [, file2] of part.all()) isRequested.room[file2] = true;
    }
    using resolving = pinned(Session.new());
    const resolver = pinned(Resolver.new(resolving, this.host, this.options));
    const reachedFromCode: Pinned<Vec<boolean>> | null = isCompileBuild ? this.reachedFromCode() : null;
    const visits = pinned(this.visitsFrom(resolver, isRequested.all(), reachedFromCode !== null ? reachedFromCode.all() : null));
    const problems = pinned(new Vec<[[u32, u32, u32] | null, Pinned<Problem>]>());
    // `seen[data]` has another name.
    const isForced = this.options.forceConsistentCasingInFileNames !== false;
    for (const file of respelled) {
      if (!isForced) continue;
      for (const toFile of this.withByPath(visits.room[file].all()).all()) {
        const toFileVisits = toFile.all();
        for (let i = 1; i < toFileVisits.length; i++) {
          const visit = toFileVisits[i];
          // A different drive letter isn't an error.
          if (!isSame(withoutRoot(visit.name.bytes()), withoutRoot(toFile.room[0].name.bytes()))) {
            const to = i + 1;
            const isReferredTo = anyFrom(0, to, i2 => toFile.room[i2].isReference());
            const toFile2 = toFile.all();
            const existing = displayedPath(toFile2[0].name.bytes());
            const name = displayedPath(visit.name.bytes());
            let code: u32;
            let args: [Bytes, Bytes];
            if (!visit.isReference() && isReferredTo) {
              code = 1261;
              args = [cowDeref_U8s(existing), cowDeref_U8s(name)];
            } else {
              code = 1149;
              args = [cowDeref_U8s(name), cowDeref_U8s(existing)];
            }
            problems.push(this.explain(resolver, file, toFile2, visit, code, [args[0], args[1]]));
          }
        }
      }
    }
    // `seen[data]` of a task that is redirected, which has no reasons and no file.
    const noFile = this.modules.length;
    const isCaseSensitive = this.host.isCaseSensitive();
    for (const file of respelled) {
      if (!isForced) continue;
      const seen = pinned(new Vec<Bytes>());
      for (const item of visits.room[file].all()) {
        const name = this.redirectedFrom(item);
        if (name === null) continue;
        const checkedName = seen.all().find(item => isSamePath(item, name, isCaseSensitive)) ?? null;
        if (checkedName !== null && !isSame(withoutRoot(checkedName), withoutRoot(name))) {
          const names = displayedPath(name);
          const names2 = displayedPath(checkedName);
          const because: Pinned<Visit> | null = item;
          const args: Bytes = cowDeref_U8s(names);
          const args2: Bytes = cowDeref_U8s(names2);
          problems.push(this.explain(resolver, noFile, [], because, 1149, [args, args2]));
        } else if (checkedName === null) {
          seen.push(name);
        }
      }
    }
    // `tasksSeenByNameIgnoreCase`
    for (const caseVariants2 of caseVariants) {
      const all = caseVariants2.all();
      const each = pinned(new Vec<[u32, Pinned<Vec<Pinned<Visit>>>]>());
      for (const item of all) {
        const file = item[1];
        const byPathOf = pinned(this.byPathOf(visits.room[file].all(), item[0]));
        if (byPathOf.length === 0) continue;
        each.push([file, byPathOf]);
      }
      sharedSortByKey(each.all(), it => it[1].room[0].order, usizeCmp);
      if (each.length === 0) continue;
      const file = each.room[0][0];
      const toFile = each.room[0][1];
      const others = subarray(each.room, 1, each.length);
      for (const [, toOther] of others) {
        const visit = toOther.room[0];
        let left = toFile.all();
        let found: boolean = false;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const item = left2[0];
          if (item.order >= visit.order) continue;
          if (item.isReference()) {
            found = true;
            break;
          }
        }
        const toFile2 = toFile.all();
        const existing = displayedPath(toFile2[0].name.bytes());
        const name = displayedPath(visit.name.bytes());
        let code: u32;
        let args: [Bytes, Bytes];
        if (!visit.isReference() && found) {
          code = 1261;
          args = [cowDeref_U8s(existing), cowDeref_U8s(name)];
        } else {
          code = 1149;
          args = [cowDeref_U8s(name), cowDeref_U8s(existing)];
        }
        problems.push(this.explain(resolver, file, toFile2, visit, code, [args[0], args[1]]));
      }
    }
    return problems.moved();
  }
}

/** `toFileName` of `toDiagnostic` without `relativeFileName`. */
function displayedFileName(fileName: Bytes): Buf {
  const path = displayedPath(fileName);
  const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
  return buf.moved();
}

/**
 * `computeDiagnostic` of `fileIncludeKindRootFile`: the code and the arguments of the message that
 * explains why the file at `path` is a root file.
 */
function rootFileReason(included: Pinned<Included>, path: Bytes, toFileName: (a: Bytes) => Pinned<Buf>): [u32, Pinned<Vec<Pinned<Buf>>>] {
  const options = included.options;
  if (options.configPath.length === 0) return [1427, new Vec<Pinned<Buf>>()];
  const spec = included.matchedFileSpec(path);
  if (spec !== null) return [1409, vecOf([Buf.of(spec), toFileName(path)])];
  if (options.isDefaultIncludeSpec) return [1457, new Vec<Pinned<Buf>>()];
  const spec2 = matchedIncludeSpec(options.includeSpecs.all(), options.baseDir.bytes(), path, included.host.isCaseSensitive());
  if (spec2 !== null) return [1407, vecOf([Buf.of(spec2), toFileName(options.configPath.bytes())])];
  return [1427, new Vec<Pinned<Buf>>()];
}

/**
 * `explainRedirectAndImpliedFormat`: the code and the arguments of the message that explains the
 * module format `module` is emitted as.
 */
function impliedFormatReason(
  resolver: Pinned<Resolver>,
  options: Pinned<Options>,
  module: Pinned<Module>,
  toFileName: (a: Bytes) => Pinned<Buf>,
): [u32, Pinned<Vec<Pinned<Buf>>>] | null {
  if (!module.isModule()) return null;
  // `loadSourceFileMetaData`, which `parseTask.load` doesn't call for a library.
  const iterator = pinned(ancestors(parentDirectory(module.path.pretty)));
  let found: [Json, Bytes] | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (module.isLib) continue;
    const f = (dir: Bytes): [Json, Bytes] | null => {
      const packageJson = resolver.packageJson(dir);
      if (packageJson === null) return null;
      return [packageJson, dir];
    };
    const json = f(next);
    if (json !== null) {
      found = json;
      break;
    }
  }
  const scope: [Pinned<Buf>, Json] | null = found !== null ? [join(found[1], letters("package.json")), found[0]] : null;
  const isTypeRecorded =
    (options.resolvesLikeNode && formatByExtension(module.path.pretty) === ResolutionMode.None) ||
    contains(module.path.pretty, letters("/node_modules/"));
  const json: Json | null = scope !== null && isTypeRecorded ? jsonGet(scope[1], letters("type")) : null;
  const bytes: Bytes | null = json !== null ? jsonAsStr(json) : null;
  const packageType = bytes ?? NOTHING;
  const packageJson: Pinned<Buf> | null = scope !== null ? toFileName(scope[0].bytes()) : null;
  const impliedFormat = module.impliedFormat;
  if (impliedFormat === ResolutionMode.Import && packageJson !== null && isText(packageType, "module")) return [1458, vecOf([packageJson])];
  if (impliedFormat === ResolutionMode.Require && packageJson !== null && packageType.length !== 0) return [1459, vecOf([packageJson])];
  if (impliedFormat === ResolutionMode.Require && packageJson !== null) return [1460, vecOf([packageJson])];
  if (impliedFormat === ResolutionMode.Require && packageJson === null) return [1461, new Vec<Pinned<Buf>>()];
  return null;
}

/** `sourceFileMayBeEmitted` */
export function sourceFileMayBeEmitted(options: Pinned<Options>, module: Pinned<Module>, isCaseSensitive: boolean): boolean {
  if (module.facts.kind === FileKind.Declaration || module.isFromExternalLibrary) return false;
  // The referenced project emits its own sources.
  if (options.isSourceOfReferencedProject(module.path.pretty)) return false;
  // `GetCommonSourceDirectory`, if `rootDir` or the configuration file determines it.
  let common: Bytes;
  if (options.rootDir.length === 0) {
    common = parentDirectory(options.configPath.bytes());
  } else {
    const rootDir = options.rootDir.bytes();
    common = rootDir;
  }
  // `GetSourceFilePathInNewDirWorker`: a JSON file outside that directory would overwrite itself.
  return (
    (module.facts.kind as FileKind) !== FileKind.Json ||
    (options.outDir.length !== 0 &&
      (common.length === 0 ||
        (containsPath(common, module.path.pretty, isCaseSensitive) && !isSamePath(options.outDir.bytes(), common, isCaseSensitive))))
  );
}

/**
 * `GetSourceFilePathInNewDir`: the path under `dir` that mirrors the path of `path` relative to
 * the common source directory. A file outside that directory keeps its path.
 */
function sourceFilePathInNewDir(dir: Bytes, path: Bytes, common: Bytes | null, isCaseSensitive: boolean): Buf {
  if (common !== null && dir.length !== 0 && containsPath(common, path, isCaseSensitive))
    return join(
      dir,
      trimStartWith(common.length <= path.length ? cut(path, common.length) : NOTHING, (c: u32): boolean => c === ch("/")),
    );
  return Buf.of(path);
}

/** `GetDeclarationEmitOutputFilePath` */
export function declarationEmitOutputFilePath(options: Pinned<Options>, path: Bytes, common: Bytes | null, isCaseSensitive: boolean): Buf {
  let dir: Bytes;
  if (options.declarationDir.length === 0) {
    dir = options.outDir.bytes();
  } else if (!options.emitsDeclarations) {
    dir = options.outDir.bytes();
  } else {
    const declarationDir = options.declarationDir.bytes();
    dir = declarationDir;
  }
  // `GetDeclarationEmitExtensionForPath`
  const extension = fileExtensionIsOneOf(path, PARSE_FILE_MJS_ETC)
    ? letters(".d.mts")
    : fileExtensionIsOneOf(path, PARSE_FILE_TABLE)
      ? letters(".d.cts")
      : letters(".d.ts");
  const moved = pinned(sourceFilePathInNewDir(dir, path, common, isCaseSensitive));
  return concat(removeFileExtension(moved.bytes()), extension);
}

/** `GetOutputExtension` */
export function getOutputExtension(options: Pinned<Options>, path: Bytes): Bytes {
  "use inline";
  if (fileExtensionIsOneOf(path, [letters(".json")])) return letters(".json");
  if (options.jsx === JsxEmit.Preserve && fileExtensionIsOneOf(path, GET_OUTPUT_EXTENSION_TABLE)) return letters(".jsx");
  if (fileExtensionIsOneOf(path, GET_OUTPUT_EXTENSION_MTS_ETC)) return letters(".mjs");
  if (fileExtensionIsOneOf(path, GET_OUTPUT_EXTENSION_CTS_ETC)) return letters(".cjs");
  return letters(".js");
}

/** `getOwnEmitOutputFilePath` */
export function ownEmitOutputFilePath(options: Pinned<Options>, path: Bytes, common: Bytes | null, isCaseSensitive: boolean): Buf {
  const moved = pinned(sourceFilePathInNewDir(options.outDir.bytes(), path, common, isCaseSensitive));
  const extension = getOutputExtension(options, path);
  return concat(removeFileExtension(moved.bytes()), extension);
}

/**
 * `UseCaseSensitiveFileNames` of `Program.comparePathsOptions`. Nothing assigns that field, so
 * it's Go's zero value on every file system.
 */
export const COMPARE_PATHS_CASE_SENSITIVE: boolean = false;

/**
 * The parts of `verifyCompilerOptions` that depend on which files are emitted and where: 6307 for
 * a source file that a composite project doesn't list, 6059 (`checkSourceFilesBelongToPath`) for
 * one that isn't under `rootDir`, 5009 and 5011 for the common source directory, and
 * `verifyEmitFilePath`, which is 5055 for an output file that's an input file and 5056 for one
 * that two input files are emitted to. Errors reported at a position in a file go to
 * `includeErrors`. Also returns `CommonSourceDirectory`, if anything depends on it.
 */
function outputPathErrors(
  included: Pinned<Included>,
  summaries: Lasting<ModuleSummary[]>,
  includeErrors: Pinned<Vec<[FileId, u32, u32, Pinned<Problem>]>>,
): [Pinned<Records<Problem>>, Pinned<Buf> | null] {
  const { host, options } = included;
  const modules = included.modules;
  const byPath = included.byPath;
  const roots = included.roots;
  const errors = pinned(new Records<Problem>());
  const isCaseSensitive = host.isCaseSensitive();
  const declarationDir = options.emitsDeclarations ? options.declarationDir.bytes() : NOTHING;
  const dependsOnCommonDirectory =
    options.outDir.length !== 0 || options.rootDir.length !== 0 || options.specifiesSourceOrMapRoot || declarationDir.length !== 0;
  if (options.noEmit && !options.composite && !dependsOnCommonDirectory) return [errors, null];
  // See `Options.ownRoots`.
  const ownRoots = options.ownRoots;
  let x: Pinned<Vec<boolean>> | null;
  if (ownRoots !== null) {
    const count = Math.min(roots.length, ownRoots);
    const pending = pinned(new Vec<u32>());
    for (let i = 0; i < count; i++) {
      const fileId = byPath.get(roots[i].bytes());
      if (fileId === null) continue;
      pending.push(fileId);
    }
    const isReached = pinned(vecOf(filled(modules.length, false)));
    while (pending.length > 0) {
      const file = pending.pop();
      const old = isReached.room[file];
      isReached.room[file] = true;
      if (!old) pending.add(modules[file].module.module.edges);
    }
    x = isReached;
  } else {
    x = null;
  }
  const reachedFromOwnRoots = x;
  const count = Math.min(modules.length, summaries.length);
  const sources = pinned(new Vec<Pinned<Module>>());
  const paths = pinned(new Vec<Bytes>());
  for (let i = 0; i < count; i++) {
    const modulesModule = modules[i];
    const summary = summaries[i];
    if (!summary.mayBeEmitted) continue;
    const fileName = summary.fileName;
    const module = modulesModule.module.module;
    if (reachedFromOwnRoots !== null) {
      const fileId = byPath.get(module.path.pretty);
      if (!(fileId !== null && reachedFromOwnRoots.room[fileId])) continue;
    }
    sources.push(modulesModule.module.module);
    paths.push(fileName);
  }
  let explained: Pinned<Vec<[[FileId, u32, u32] | null, Pinned<Problem>]>> = new Vec<[[u32, u32, u32] | null, Pinned<Problem>]>();
  if (options.composite) {
    const arg = options.configPath.bytes();
    const isWrong = (module: Pinned<Module>, isRoot: boolean): boolean => {
      return (
        !isRoot && (reachedFromOwnRoots === null || isSomeAnd(byPath.get(module.path.pretty), fileId => reachedFromOwnRoots.room[fileId]))
      );
    };
    explained = included.explainSourceFiles(6307, arg, isWrong);
  }
  // `CommonSourceDirectory`, if anything depends on it. `null`: there is none.
  let common: Pinned<Buf> | null = null;
  if (dependsOnCommonDirectory) {
    const specified =
      options.rootDir.length !== 0
        ? options.rootDir.bytes()
        : options.configPath.length !== 0
          ? parentDirectory(options.configPath.bytes())
          : NOTHING;
    if (specified.length === 0) {
      common = commonDirectoryOf(paths.all(), options.currentDirectory.bytes(), isCaseSensitive);
    } else {
      const isWrong = (module: Pinned<Module>, given: boolean): boolean => {
        return (
          !containsPath(specified, module.path.pretty, COMPARE_PATHS_CASE_SENSITIVE) &&
          (reachedFromOwnRoots === null || isSomeAnd(byPath.get(module.path.pretty), fileId => reachedFromOwnRoots.room[fileId]))
        );
      };
      explained.add(included.explainSourceFiles(6059, specified, isWrong).all());
      common = Buf.of(specified);
    }
    if (common === null && options.outDir.length !== 0) {
      errors.push(Problem.new(5009, [], { kind: ConfigLocationKind.Key, first: letters("outDir"), second: NOTHING }));
    }
  }
  const problems = explained.all();
  for (const [at, problem] of problems) {
    if (at !== null) {
      const [file, start, end] = at;
      includeErrors.push([file, start, end, problem]);
    } else {
      errors.push(problem);
    }
  }
  if (options.noEmit) return [errors, common];
  // Before TypeScript 6 it was the common directory of the sources, with or without a
  // configuration file.
  if (
    !options.composite &&
    options.rootDir.length === 0 &&
    options.configPath.length !== 0 &&
    (options.outDir.length !== 0 || declarationDir.length !== 0)
  ) {
    const computed = commonDirectoryOf(paths.all(), options.currentDirectory.bytes(), isCaseSensitive);
    if (computed !== null && !isSamePath(computed.bytes(), parentDirectory(options.configPath.bytes()), isCaseSensitive)) {
      let one: Bytes;
      let other: Bytes;
      if (options.outDir.length === 0) {
        one = letters("declarationDir");
        other = NOTHING;
      } else {
        one = letters("outDir");
        other = letters("declarationDir");
      }
      const lastIndex = immutableLastIndexOfChar(options.configPath.bytes(), ch("/"));
      const configName = cut(options.configPath.room, lastIndex !== null ? lastIndex + 1 : 0, options.configPath.length);
      const relative = pinned(relativeFromFile(options.configPath.bytes(), computed.bytes(), COMPARE_PATHS_CASE_SENSITIVE));
      errors.push(
        Problem.new(5011, [configName, relative.bytes()], { kind: ConfigLocationKind.Key, first: one, second: other }).with(1, 5111, []),
      );
    }
  }
  if (options.suppressOutputPathCheck) return [errors, common];
  const seen = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  const verify = (output: Pinned<Buf>): void => {
    if (byPath.contains(output.bytes())) {
      const problem = pinned(Problem.new(5055, [cowDeref_U8s(displayedPath(output.bytes()))], { kind: ConfigLocationKind.Nowhere }));
      errors.push(options.hasConfigFile ? problem : problem.with(1, 5068, []));
    }
    const path = toPath(output.bytes(), isCaseSensitive);
    const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
    if (!seen.insert(buf)) {
      errors.push(Problem.new(5056, [cowDeref_U8s(displayedPath(output.bytes()))], { kind: ConfigLocationKind.Nowhere }));
      return;
    }
  };
  for (const module of sources.all()) {
    const path = module.path.pretty;
    const isJson = module.facts.kind === FileKind.Json;
    if (!options.emitDeclarationOnly) {
      const output = pinned(ownEmitOutputFilePath(options, path, common !== null ? common.bytes() : null, isCaseSensitive));
      // A JSON file whose output path equals its input path isn't emitted.
      if (!isJson || !isSame(output.bytes(), path)) {
        const map = pinned(concat(output.bytes(), letters(".map")));
        verify(output);
        if (options.writesSourceMaps && !isJson) verify(map);
      }
    }
    if (options.emitsDeclarations && !isJson) {
      const output = pinned(declarationEmitOutputFilePath(options, path, common !== null ? common.bytes() : null, isCaseSensitive));
      const map = pinned(concat(output.bytes(), letters(".map")));
      verify(output);
      if (options.writesDeclarationMaps) verify(map);
    }
  }
  if (options.buildInfoFileName.length !== 0) verify(pinned(options.buildInfoFileName.clone()));
  return [errors, common];
}

/**
 * `GetSymbolNameForPrivateIdentifier`: `#x` is scoped to the class that declares it. From here on
 * it is spelled `\xFE#x@<hash of the path>.<class>` (`PRIVATE_NAME_PREFIX`), at its declaration
 * and at every reference. An `#x` that no enclosing class declares stays `#x`, which resolves to
 * nothing. A member of an interface, a type literal or an object literal is spelled like an `#x`
 * of the class that contains it.
 */
export function renamePrivateNames(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, atoms: Pinned<Interner>, path: Bytes): void {
  "use inline";
  renamePrivateNamesWith(hir, bound, atoms, path, (given, class_) => class_);
}

/** `findClass`: the class of a reference, given the entry of `Bound.privateClass` for it. `null`: it stays `#x`. */
export function renamePrivateNamesWith(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  atoms: Pinned<Interner>,
  path: Bytes,
  findClass: (a: ExprId, b: ClassId) => ClassId | null,
): void {
  const file = spreadHash(path, boxU8sHash);
  const renamedNames = pinned(HashMapHashMap.default2<[u32, SemaAtom], SemaAtom, typeof OfU32AndAtomAtom>(OfU32AndAtomAtom));
  const end = hir.classes.length;
  for (let class_ = 0; class_ < end; class_++) {
    const self = hir.classes[class_].members;
    const from = self.start;
    const end2 = (self.start + self.len) >>> 0;
    for (let i = from; i < end2; i++) {
      const member = scopeIdFrom(i);
      const key = hir.members[member].key;
      if (key.kind === PropKeyKind.Private) {
        const name = key.value;
        const atom = renamedNames.findOrInsertWith([class_, name], () => {
          const spelled = pinned(concat(letters("\xfe"), atoms.bytes(name)));
          spelled.push(64);
          spelled.addText(file.toString(16));
          spelled.push(46);
          spelled.addDigits(class_);

          return atoms.intern(spelled.bytes());
        });
        hir.members[member] = hir.members[member].withKey({ kind: PropKeyKind.Private, value: renamedNames.rows.values.room[atom] });
      }
    }
  }
  const list = bound.privateNamesOutsideClassBodies;
  const all: Lasting<[Decl, u32][]> = list !== null ? list.all() : [];
  for (const [decl, class_] of all) {
    let key: Aim<PropKey>;
    if (decl.kind === DeclKind.Member) {
      const m = decl.value;
      key = new ToPlace<PropKey>(
        () => hir.members[m].key,
        propKey => {
          hir.members[m] = hir.members[m].withKey(propKey);
        },
      );
    } else if (decl.kind === DeclKind.Property) {
      const p = decl.value;
      key = new ToPlace<PropKey>(
        () => hir.props[p].key,
        propKey => {
          hir.props[p] = hir.props[p].withKey(propKey);
        },
      );
    } else {
      continue;
    }
    const keyAimed = aimed<PropKey>(key);
    if (keyAimed.kind === PropKeyKind.Private) {
      const name = keyAimed.value;
      const atom = renamedNames.findOrInsertWith([class_, name], () => {
        const spelled = pinned(concat(letters("\xfe"), atoms.bytes(name)));
        spelled.push(64);
        spelled.addText(file.toString(16));
        spelled.push(46);
        spelled.addDigits(class_);

        return atoms.intern(spelled.bytes());
      });
      aim<PropKey>(key, { kind: PropKeyKind.Private, value: renamedNames.rows.values.room[atom] });
    }
  }
  const privateClass = bound.privateClass;
  const all2: Lasting<[u32, u32][]> = privateClass !== null ? privateClass.all() : [];
  for (const [e, class_] of all2) {
    const classId = findClass(e, class_);
    if (classId !== null) {
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.PrivateIdentifier) {
        const name: Aim<SemaAtom> =
          kind.kind === ExprKindTag.Dot
            ? new ToPlace<u32>(
                () => getNameOfExprKind(hir.exprs[e].kind),
                x => {
                  hir.exprs[e] = hir.exprs[e].withKind(withNameOfExprKind(hir.exprs[e].kind, x));
                },
              )
            : kind.kind === ExprKindTag.PrivateIdentifier
              ? new ToPlace<u32>(
                  () => getValueOfExprKind(hir.exprs[e].kind),
                  x => {
                    hir.exprs[e] = hir.exprs[e].withKind({ kind: ExprKindTag.PrivateIdentifier, value: x });
                  },
                )
              : unreachable();
        const name2 = aimed<u32>(name);
        const atom = renamedNames.findOrInsertWith([classId, name2], () => {
          const spelled = pinned(concat(letters("\xfe"), atoms.bytes(name2)));
          spelled.push(64);
          spelled.addText(file.toString(16));
          spelled.push(46);
          spelled.addDigits(classId);

          return atoms.intern(spelled.bytes());
        });
        aim<u32>(name, renamedNames.rows.values.room[atom]);
      }
    }
  }
}

/** The `e` of `export default e`, `export = e`, `module.exports = e` or `exports.x = e`, if `decl` is one of them. */
export function aliasLikeExpression(hir: Pinned<FileInInArena>, decl: Decl): ExprId | null {
  if (decl.kind === DeclKind.ExportExpr) {
    const stmt = decl.value;
    const kind = hir.stmts[stmt].kind;
    if (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) return kind.value;
    return null;
  }
  if (decl.kind === DeclKind.ModuleExports || decl.kind === DeclKind.ExportsProperty) {
    const assignment = decl.value;
    // `getTargetOfBinaryExpression`
    const kind = hir.exprs[assignment].kind;
    if (kind.kind === ExprKindTag.Assign) return kind.value;
    return null;
  }
  return null;
}

/** `getExcludedSymbolFlags` */
export function getExcludedSymbolFlags(flags: SymFlags): SymFlags {
  const all: Lasting<[u32, u32][]> = [
    [SYM_FLAGS_BLOCK_SCOPED_VARIABLE, SYM_FLAGS_BLOCK_SCOPED_VARIABLE_EXCLUDES],
    [SYM_FLAGS_FUNCTION_SCOPED_VARIABLE, SYM_FLAGS_FUNCTION_SCOPED_VARIABLE_EXCLUDES],
    [SYM_FLAGS_PROPERTY, SYM_FLAGS_PROPERTY_EXCLUDES],
    [SYM_FLAGS_ENUM_MEMBER, SYM_FLAGS_ENUM_MEMBER_EXCLUDES],
    [SYM_FLAGS_FUNCTION, SYM_FLAGS_FUNCTION_EXCLUDES],
    [SYM_FLAGS_CLASS, SYM_FLAGS_CLASS_EXCLUDES],
    [SYM_FLAGS_INTERFACE, SYM_FLAGS_INTERFACE_EXCLUDES],
    [SYM_FLAGS_REGULAR_ENUM, SYM_FLAGS_REGULAR_ENUM_EXCLUDES],
    [SYM_FLAGS_CONST_ENUM, SYM_FLAGS_CONST_ENUM_EXCLUDES],
    [SYM_FLAGS_VALUE_MODULE, SYM_FLAGS_VALUE_MODULE_EXCLUDES],
    [SYM_FLAGS_METHOD, SYM_FLAGS_METHOD_EXCLUDES],
    [SYM_FLAGS_GET_ACCESSOR, SYM_FLAGS_GET_ACCESSOR_EXCLUDES],
    [SYM_FLAGS_SET_ACCESSOR, SYM_FLAGS_SET_ACCESSOR_EXCLUDES],
    [SYM_FLAGS_TYPE_PARAMETER, SYM_FLAGS_TYPE_PARAMETER_EXCLUDES],
    [SYM_FLAGS_TYPE_ALIAS, SYM_FLAGS_TYPE_ALIAS_EXCLUDES],
    [SYM_FLAGS_ALIAS, SYM_FLAGS_ALIAS_EXCLUDES],
  ];
  let sum: u32 = 0;
  for (const item of all) {
    const other = item[0];
    if ((flags & other) >>> 0 !== other) continue;
    sum = (sum | item[1]) >>> 0;
  }
  return (sum & ~((flags & SYM_FLAGS_REPLACEABLE_BY_METHOD) !== 0 ? SYM_FLAGS_METHOD : 0)) >>> 0;
}

export const enum RootFileNamesKind {
  Listed,
  ListedAndFound,
  /** Called once, beside the load of the code files of a compile build. */
  Unlisted,
}
export type RootFileNames =
  | { readonly kind: RootFileNamesKind.Listed; readonly value: Lasting<Pinned<Buf>[]> }
  | {
      readonly kind: RootFileNamesKind.ListedAndFound;
      readonly first: Lasting<Pinned<Buf>[]>;
      readonly second: () => Pinned<Vec<Pinned<Buf>>> | null;
    }
  | { readonly kind: RootFileNamesKind.Unlisted; readonly value: (a: (a: Bytes) => void) => Pinned<Vec<Pinned<Buf>>> };

const enum Read {
  No,
  /** `Bound.isBoundInPart`, and no other file that is read names it. */
  Part,
  Whole,
}

const AFTER_IMPORTS: [boolean, u32] = [true, 0xffffffff];

const NOT_COUNTED: usize = USIZE_MAX;

class Share implements Value {
  constructor(
    readonly component: u32,
    readonly files: Lasting<FileId[]>,
  ) {}
}

class SplitComponent implements Value {
  readonly unfinishedAt: Inline<Lasting<u32[]>, 1>;

  get unfinished(): u32 {
    return this.unfinishedAt[0];
  }

  set unfinished(x: u32) {
    this.unfinishedAt[0] = x;
  }

  constructor(
    public shares: [u32, u32],
    unfinished: u32,
  ) {
    this.unfinishedAt = [unfinished];
  }

  moved(): SplitComponent {
    return new SplitComponent(this.shares, this.unfinished);
  }

  become(this: Pinned<SplitComponent>, other: SplitComponent): void {
    this.shares = other.shares;
    this.unfinished = other.unfinished;
  }

  swapWith(this: Pinned<SplitComponent>, other: Pinned<SplitComponent>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }
}

class Queue implements Value {
  constructor(
    /** `priority` of each component that's ready to be linked. */
    readonly ready: Inline<Pinned<BinaryHeap<u64, typeof OfU64>>>,
    public finished: usize,
    /** Number of components in each level that haven't been taken by a thread. */
    readonly notTaken: Inline<Pinned<Vec<usize>>>,
    /** Lowest level with a nonzero `notTaken`. */
    public lowest: usize,
    /** Number of threads that have started and haven't exited. */
    public present: usize,
    /** Number of those threads sleeping because `ready` is empty. */
    public asleep: usize,
  ) {}

  moved(): Queue {
    return new Queue(this.ready.moved(), this.finished, this.notTaken.moved(), this.lowest, this.present, this.asleep);
  }
}

class ThrownParse {
  constructor(readonly error: Parse) {}
}

export class ThrownSym implements Value {
  constructor(readonly error: Sym) {}
}

export class OfFileId {
  static hashOne(self: FileId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfSym {
  static hashOne(self: Sym): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: Sym, other: Sym): boolean {
    "use inline";
    return self.eq(other);
  }
}

export function symVisit_KeyWriter(sym: Sym, visitor: Pinned<KeyWriter>): void {
  return sym.visit_2(visitor, keyWriterPlain_SymbolId);
}

export function symVisit_Ranking(sym: Sym, visitor: Pinned<Ranking>): void {
  return sym.visit_2(visitor, rankingPlain_SymbolId);
}
