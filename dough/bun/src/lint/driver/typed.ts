"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isSame, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, isSomeAnd, orNull, orderOf } from "../../../rust/core.ts";
import { orderOfOptions, orderOfTexts } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type Aim, ToPlace, aimed, boxed, oneOf } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, chunkByList, filled, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { int, letters, subarray, wrapU64 } from "dough";
import { contains, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { mergeSortSliceBy, sortSliceByKey, sortSlice_VecU8 } from "../../collections/index-sort.ts";
import { reverseUsizeCmp, stringDefault, u32Cmp } from "../../common/answers.ts";
import { OfBuf, OfBytes4, OfMaybeResolvedConfig } from "../../common/manuals.ts";
import { Dots } from "../../glob/matcher.ts";
import { Pattern } from "../../glob/pattern.ts";
import { isGlob } from "../../glob/scan.ts";
import { Severity } from "../context.ts";
import { type Listing, isFile, list, read as driverFsRead } from "./fs.ts";
import { read as driverGitRead } from "./git.ts";
import { type Context, orderFixesAsOxlint, unusedDirectivesAsOxlint } from "./lint.ts";
import { Counts, FileResult } from "./results.ts";
import type { Environment } from "./run.ts";
import { Picomatch, fromPicomatch } from "../glob.ts";
import { LintGraphGraphAsModules } from "../graph/index.ts";
import { collectSortedByKey } from "../index.ts";
import { inferGlobalsIsFor } from "../language.ts";
import { stringsOf } from "../linter/config/rc.ts";
import { MAX_AUTOFIX_PASSES, applyFixes, breaksSyntax } from "../linter/fixer.ts";
import { InferredGlobal, InferredGlobals, ProgramGlobals, chosen } from "../linter/globals/inferred.ts";
import { LintOptions, type LintResult } from "../linter/index.ts";
import { Details, LintMessage, NotNumbers, type RuleId, RuleIdKind, type Suggestion, type Suppression } from "../linter/message.ts";
import type { ResolvedConfig } from "../linter/resolved.ts";
import {
  basename,
  dirname,
  fromNative as pathsFromNative,
  portable,
  relativeEscaped,
  resolve,
  toNative as lintPathsToNative,
} from "../paths.ts";
import type { File } from "../runner.ts";
import { isTooLargeForFlowAnalysis, withFileAndModules } from "../types/index.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref2, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap, entryOrInsertWith2 } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { Checker } from "../../sema/check/flow.ts";
import { checkerBound, checkerHir } from "../../sema/check/index.ts";
import {
  Provided,
  asRead,
  fromNative as driverHostFromNative,
  isBelowBackslash,
  isBundled,
  toNative as driverHostToNative,
} from "../../sema/driver/host.ts";
import {
  type Diagnostic,
  type Incomplete,
  LibsKind,
  ListedProjects,
  PlanOptions,
  type RejectedProgram,
  type Report,
  Request,
  TaskSize,
  WithoutInclude,
  checkProvidedThen,
  parseCommandLine,
} from "../../sema/driver/index.ts";
import { type Json, JsonKind, jsonAsStr, jsonGet, jsonIsTruthy, jsonStringify } from "../../sema/json.ts";
import { Category } from "../../sema/messages.ts";
import type { FileId, Files as ProgramFiles, GlobalName } from "../../sema/program.ts";
import { inside, isJavascript, isSamePath, toFileNameLowerCase } from "../../sema/resolve.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { GuardedBy } from "../../threading/guarded.ts";

const RULES_THAT_NEED: Bytes = letters("\n  Rules that need type information may have missed problems there. This is a bug in Bun.");

const THE_CODE_IS: Bytes = letters("The code is nested too deeply for the type checker. Type errors in this file may be missing.");

const THE_TYPE_CHECKER_CANNOT_READ_A_PATH_THAT: Bytes = letters(
  "The type checker cannot read a path that has a backslash in a directory's name: ",
);

const THE_TYPE_CHECKER_CANNOT_READ_THIS_FILE_BECAUSE: Bytes = letters(
  "The type checker cannot read this file because a directory in its path has a backslash in its name.",
);

const THE_TYPE_CHECKER_RAN_OUT: Bytes = letters(
  "The type checker ran out of stack. Type errors in this file may be missing. This is a bug in Bun.",
);

class FileGlobalsAsInferredGlobals extends InferredGlobals {
  constructor(readonly it: Gc<Ref<FileGlobals>>) {
    super();
  }

  of(a: Bytes): ProgramGlobals | null {
    return this.it.value.of(a);
  }

  chosen(a: Bytes): ProgramGlobals | null {
    return chosen(this.it.value, a);
  }
}

class TypedListedAsListedProjects extends ListedProjects {
  constructor(readonly it: Gc<Ref<Listed>>) {
    super();
  }

  of(a: Bytes, b: boolean): Lasting<Pinned<Buf>[]> {
    return this.it.value.of(a, b);
  }
}

/** A file to lint. */
export class Typed implements Value {
  constructor(
    readonly path: Bytes,
    readonly config: Pinned<ResolvedConfig>,
    /** Its text, if it comes from standard input instead of the disk. */
    readonly text: Pinned<Buf> | null,
  ) {}
}

/**
 * Type checks the programs that `files` belong to and lints the files at `indices`. `null` for a file that's in no
 * program, or that can't be linted there.
 */
function checkAndLint(
  context: Pinned<Context>,
  environment: Pinned<Environment>,
  files: Lasting<Typed[]>,
  indices: Lasting<usize[]>,
  alreadyRead: Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>,
  isFirstPass: boolean,
): Vec<[Pinned<LintResult>, Pinned<Buf> | null] | null> {
  // tsgolint picks each file's project itself. oxlint doesn't pass it `--tsconfig`.
  const end = indices.length;
  const yes = pinned(new Vec<usize>());
  const no = pinned(new Vec<usize>());
  for (let item = 0; item < end; item++) {
    if (files[indices[item]].config.language.isOxlint) yes.push(item);
    else no.push(item);
  }
  if (yes.length === 0) {
    return checkAndLintIn(context, environment, files, indices, alreadyRead, { kind: ProjectKind.Nearest }, isFirstPass)[0].moved();
  }
  const linted = mappedList<usize, [Pinned<LintResult>, Pinned<Buf> | null] | null>(indices, item => null);
  const check_ = (
    positions: Lasting<usize[]>,
    alreadyRead: Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>,
    project: Project,
  ): [Pinned<Vec<usize>>, boolean] => {
    // Returns the files that no project includes, and whether any of them wasn't linted.
    const some = mappedList<usize, usize>(positions, item => indices[item]);
    const [batchResults, programKind]: [Pinned<Vec<[Pinned<LintResult>, Pinned<Buf> | null] | null>>, Pinned<Vec<ProgramKind>>] =
      checkAndLintIn(context, environment, files, some.all(), alreadyRead, project, isFirstPass);
    const inNoProject = pinned(new Vec<usize>());
    let hasUnlinted: boolean = false;
    const lintResults = batchResults.all();
    const count = Math.min(positions.length, lintResults.length);
    const programKinds = programKind.all();
    const count2 = Math.min(count, programKinds.length);
    for (let i = 0; i < count2; i++) {
      const at = positions[i];
      const lintedFile = lintResults[i];
      const programKind = programKinds[i];
      const isUnlinted = lintedFile === null && programKind !== ProgramKind.ProjectRejected;
      if (isUnlinted || programKind === ProgramKind.InNoProject) inNoProject.push(at);
      hasUnlinted ||= isUnlinted;
      linted.room[at] = lintedFile;
    }
    return [inNoProject, hasUnlinted];
  };
  if (no.length !== 0) check_(no.all(), pinned(alreadyRead.cloneBuf()), { kind: ProjectKind.Nearest });
  const config = pinned(inside(driverHostFromNative(environment.cwd.bytes()).bytes(), letters("tsconfig.of-no-project.json")));
  alreadyRead.insert_4<Pinned<Buf>>(config.clone(), Buf.of(INFERRED_PROJECT_OPTIONS));
  const [inNoProject, hasUnlinted]: [Pinned<Vec<usize>>, boolean] = check_(yes.all(), pinned(alreadyRead.cloneBuf()), {
    kind: ProjectKind.Including,
    value: config.bytes(),
  });
  // A file that its project couldn't lint also counts as in no project. All such files form one program, so it's
  // built again.
  if (hasUnlinted) check_(inNoProject.all(), alreadyRead, { kind: ProjectKind.This, value: config.bytes() });
  return linted.moved();
}

/** The kind of program a file was checked in. */
const enum ProgramKind {
  InAProject,
  /** In the program made of the files that no project includes. */
  InNoProject,
  /** Its project was rejected, so it's linted without types. */
  ProjectRejected,
}

/** tsgolint's `CreateInferredProjectProgram`: one program for all files that no project includes, including JavaScript. */
const INFERRED_PROJECT_OPTIONS: Bytes = bytesOf(
  '{"compilerOptions":{"allowJs":true,"module":"esnext","moduleResolution":"bundler","target":"es2022","jsx":"react-jsx","allowImportingTsExtensions":true,"strictNullChecks":true,"strictFunctionTypes":true,"esModuleInterop":true,"resolveJsonModule":true,"noEmit":true},"files":[]}',
);

/** Selects the project a file is checked in. */
const enum ProjectKind {
  /**
   * The one an editor would pick, or `-p`. A file that no project includes goes into the nearest config file's
   * project.
   */
  Nearest,
  /**
   * The one tsgolint would pick. See `PlanOptions.requiresIncludingProject`. A file that no project includes
   * goes into this config file's project.
   */
  Including,
  /** This config file's project. */
  This,
}
type Project =
  | { readonly kind: ProjectKind.Nearest }
  | { readonly kind: ProjectKind.Including; readonly value: Bytes }
  | { readonly kind: ProjectKind.This; readonly value: Bytes };

/**
 * Maps a `tspath.Path` to the index of a file to lint. On a case-insensitive file system, a program may spell a file
 * differently from the argument or working directory that led to it.
 */
class ByPath implements Value {
  readonly foldedAt: Inline<Lasting<(Pinned<HashMap<Pinned<Buf>, usize, typeof OfBuf>> | null)[]>, 1>;

  get folded(): Pinned<HashMap<Pinned<Buf>, usize, typeof OfBuf>> | null {
    return this.foldedAt[0];
  }

  set folded(x: Pinned<HashMap<Pinned<Buf>, usize, typeof OfBuf>> | null) {
    this.foldedAt[0] = x;
  }

  constructor(
    /** Keyed by the path in the checker's format. */
    readonly exact: Inline<Pinned<HashMap<Pinned<Buf>, usize, typeof OfBuf>>>,
    /** The same map with lowercase keys. Built on the first lookup that misses in `exact`. */
    folded: Pinned<HashMap<Pinned<Buf>, usize, typeof OfBuf>> | null,
  ) {
    this.foldedAt = [folded];
  }

  /** `name` is a program's name for a file. */
  get(this: Pinned<ByPath>, name: Bytes, isCaseSensitive: boolean): usize | null {
    const isSame2 = this.exact.lookUpBytes(name);
    if (isSame2 !== undefined) return isSame2;
    if (isCaseSensitive) return null;
    makeOnce(this.foldedAt, 0, () => {
      // If two paths differ only in case, the first one wins.
      const exact: Pinned<Vec<[Pinned<Buf>, usize]>> = collectSortedByKey<
        usize,
        Pinned<HashMap<Pinned<Buf>, usize, typeof OfBuf>>,
        Pinned<Buf>,
        usize,
        usize
      >(this.exact, it => it[1], reverseUsizeCmp);
      const all = exact.all();
      const map = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
      for (const item of all) {
        const k = pinned(toFileNameLowerCase(item[0].bytes()));
        const v = item[1];
        map.insert(k, v);
      }
      return map;
    });
    const folded = this.foldedAt[0]!;
    const k = pinned(toFileNameLowerCase(name));
    return folded.get(k);
  }
}

/** `parserOptions.project`, when it lists config files. */
class Listed implements Value {
  constructor(
    readonly byPath: Pinned<ByPath>,
    /** For each file in `byPath`, the index of its list in `lists`. */
    readonly listIndices: Pinned<Vec<usize>>,
    readonly lists: Pinned<Vec<Pinned<Vec<Pinned<Buf>>>>>,
  ) {}

  of(path: Bytes, isCaseSensitive: boolean): Lasting<Pinned<Buf>[]> {
    "use inline";
    const at = this.byPath.get(path, isCaseSensitive);
    return at !== null ? this.lists.room[this.listIndices.room[at]].all() : [];
  }

  static new(byPath: Pinned<ByPath>, files: Lasting<Typed[]>, indices: Lasting<usize[]>, cwd: Bytes): Listed {
    const cwd2 = pinned(pathsFromNative(cwd));
    // Files with the same config share a list, and so do configs with the same options.
    const byConfig = pinned(HashMap.default2<Pinned<ResolvedConfig> | null, usize, typeof OfMaybeResolvedConfig>(OfMaybeResolvedConfig));
    const byText = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
    const lists = pinned(new Vec<Pinned<Vec<Pinned<Buf>>>>());
    const listIndices = pinned(new Vec<usize>());
    listIndices.reserve(indices.length);
    for (const indice of indices) {
      const config = files[indice].config;
      const x = byConfig.findOrInsertWith(config, () => {
        const options = config.language.parserOptions;
        const text = pinned(new Buf());
        for (const name of [
          letters("project"),
          letters("projectService"),
          letters("tsconfigRootDir"),
          letters("projectFolderIgnoreList"),
        ] as const) {
          const value = jsonGet(options, name);
          if (value !== null) jsonStringify(value, text);
          else text.addShort(0x6c6c756en, 4);
          text.push(10);
        }

        return aimed<usize>(
          entryOrInsertWith2<Pinned<Buf>>(byText.entry(text), () => {
            lists.push(resolveProjectList(options, cwd2.bytes()));
            return lists.length - 1;
          }),
        );
      });
      listIndices.push(byConfig.rows.values.room[x]);
    }
    return new Listed(byPath, listIndices, lists);
  }
}

/**
 * typescript-estree 8.71's `resolveProjectList`: entries that aren't globs come first, in order, wherever they are in
 * the list, followed by each glob's matches. Paths are in the checker's format. Empty if `project` lists nothing or
 * `projectService` overrides it.
 */
function resolveProjectList(options: Json, cwd: Bytes): Vec<Pinned<Buf>> {
  const projectEntries = pinned(stringsOf(jsonGet(options, letters("project"))));
  if (projectEntries.length === 0 || isSomeAnd(jsonGet(options, letters("projectService")), json => jsonIsTruthy(json)))
    return new Vec<Pinned<Buf>>();
  const json = jsonGet(options, letters("tsconfigRootDir"));
  const root2 = json !== null ? jsonAsStr(json) : null;
  const root = root2 !== null ? pinned(resolve(cwd, portable(cwd, root2).bytes())) : pinned(Buf.of(cwd));
  const list = jsonGet(options, letters("projectFolderIgnoreList"));
  const ignored =
    list !== null && list.kind === JsonKind.Array ? pinned(stringsOf(list)) : pinned(vecOf<Bytes>([letters("**/node_modules/**")]));
  const all = projectEntries.all();
  const yes = pinned(new Vec<Bytes>());
  const no = pinned(new Vec<Bytes>());
  for (const item of all) {
    if (isGlob(item)) yes.push(item);
    else no.push(item);
  }
  const list2 = mappedList<Bytes, Pinned<Buf>>(no.all(), item => resolve(root.bytes(), portable(root.bytes(), item).bytes()));
  for (const pattern of yes.all()) list2.add(filesMatching(root.bytes(), pattern, ignored.all()).all());
  const seen = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  list2.retain(it => seen.insert(it.clone()));
  const bufs = list2.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  vec.reserve(bufs.length);
  for (const buf of bufs) vec.push(driverHostFromNative(lintPathsToNative(buf).bytes()));
  return vec.moved();
}

/**
 * Returns what tinyglobby finds for `pattern` under `root`, sorted. tinyglobby itself returns them in the order it
 * reads the directories. A symlink to a directory isn't followed.
 */
function filesMatching(root: Bytes, pattern: Bytes, ignored: Lasting<Bytes[]>): Vec<Pinned<Buf>> {
  let pattern2: Bytes = stripPrefix(pattern, "./") ?? pattern;
  // The search starts as far up as the pattern's leading `../` go.
  for (;;) {
    const rest = stripPrefix(pattern2, "../");
    if (rest === null) break;
    root = dirname(root);
    pattern2 = rest;
  }
  const pattern3 = pinned(Pattern.withDots(fromPicomatch(pattern2, Picomatch.Micromatch).bytes(), Dots.Hide));
  const ignored2 = pinned(new Records<Pattern>());
  ignored2.reserve(ignored.length);
  for (const item of ignored) ignored2.push(Pattern.withDots(fromPicomatch(item, Picomatch.Micromatch).bytes(), Dots.Hide));
  const found = pinned(new Vec<Pinned<Buf>>());
  const pending = pinned(vecOf<Pinned<Buf>>([new Buf()]));
  // Paths relative to `root`. A loop instead of recursion, because directories can be nested to any depth.
  while (pending.length > 0) {
    const directory = pending.pop();
    const path = pinned(resolve(root, directory.bytes()));
    const listing = list(lintPathsToNative(path).bytes());
    if (listing === null) continue;
    using listing2: Pinned<Listing> = listing;
    for (const entry of listing.entries.all()) {
      const relative =
        directory.length === 0 ? pinned(entry.name.moved()) : pinned(concat(directory.bytes(), letters("/"), entry.name.bytes()));
      if (entry.isDirectory) {
        const inside = pinned(concat(relative.bytes(), letters("/")));
        if (pattern3.mayMatchInside(relative.bytes())) {
          const insideRelative = inside.bytes();
          if (!ignored2.all().some(x => x.matches(insideRelative))) pending.push(relative);
        }
      } else {
        if (pattern3.matches(relative.bytes())) {
          const relative2 = relative.bytes();
          if (!ignored2.all().some(x => x.matches(relative2))) {
            const path = pinned(resolve(root, relative.bytes()));
            if (!entry.isLink || isFile(lintPathsToNative(path.clone()).bytes())) found.push(path);
          }
        }
      }
    }
  }
  sortSlice_VecU8(found.all());
  return found.moved();
}

/** The globals of a program that's loaded anyway. */
class LoadedProgramGlobals implements Value {
  constructor(
    /** For `null`, see `Files.globalNames`. */
    readonly names: Pinned<Vec<InferredGlobal>> | null,
    readonly checksJavascript: boolean,
    /**
     * Files that are in the program only because they're being linted, by the program's name for them. The project
     * doesn't include them, so they weren't written for its libraries.
     */
    readonly added: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
  ) {}

  static new(program: ProgramFiles): LoadedProgramGlobals {
    const names = program.globalNames();
    const options = program.options;
    const ownRoots = options.ownRoots;
    const added =
      ownRoots !== null ? (ownRoots <= options.files.length ? subarray(options.files.room, ownRoots, options.files.length) : null) : null;
    const inferredGlobals =
      names !== null
        ? mappedList<GlobalName, InferredGlobal>(
            names.all(),
            item => new InferredGlobal(item.name, item.isValue, item.isType, item.isWritable),
          )
        : null;
    const checksJavascript = options.checkJs === true;
    const all: Lasting<Pinned<Buf>[]> = added !== null ? added : [];
    const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const item of all) {
      const value = pinned(item.clone());
      set.insert(value);
    }
    return new LoadedProgramGlobals(inferredGlobals, checksJavascript, set.moved());
  }
}

/** `LoadedProgramGlobals`'s globals for one file. */
export class FileGlobals implements Value {
  constructor(readonly value: ProgramGlobals | null) {}

  of(given: Bytes): ProgramGlobals | null {
    return this.value;
  }
}

function checkAndLintIn(
  context: Pinned<Context>,
  environment: Pinned<Environment>,
  files: Lasting<Typed[]>,
  indices: Lasting<usize[]>,
  alreadyRead: Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>,
  project: Project,
  isFirstPass: boolean,
): [Pinned<Vec<[Pinned<LintResult>, Pinned<Buf> | null] | null>>, Pinned<Vec<ProgramKind>>] {
  {
    // What an earlier pass of `--fix`, or another program, couldn't check is checked again.
    using noted = context.notTypeChecked.lock();
    if (noted.unsynchronizedValue.length !== 0) {
      const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
      for (const indice of indices) {
        const value = pinned(lintPathsToNative(Buf.of(files[indice].path)));
        set.insert(value);
      }
      noted.unsynchronizedValue.retain(it => !set.has(it.path));
    }
  }
  const map = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
  for (let i = 0; i < indices.length; i++) {
    const k = pinned(driverHostFromNative(files[indices[i]].path));
    map.insert(k, i);
  }
  const byPath = pinned(new ByPath(map.moved(), null));
  const all = mappedList<usize, [Pinned<LintResult>, Pinned<Buf> | null] | null>(indices, item => null);
  const results = GuardedBy.new<Pinned<Vec<[Pinned<LintResult>, Pinned<Buf> | null] | null>>, never>(all);
  const options = context.lintOptions();
  // Reads a TypeScript library file's text, which the checker doesn't keep.
  const readLibrary = (path: Bytes, then: (a: Bytes) => void): void => {
    const libs = environment.libs;
    if (libs.kind === LibsKind.Bundled) {
      const libs2 = libs.value;
      if (isBundled(path)) {
        const text = libs2.read(basename(path));
        if (text !== null) {
          then(cowDeref_U8s(text));
          return;
        }
        return;
      }
    }
    const buf = caught((): Pinned<Buf> => driverFsRead(driverHostToNative(path)), ThrownSysErrorError);
    if (!(buf instanceof ThrownSysErrorError)) {
      then(buf.bytes());
      return;
    }
  };
  // Keyed by config file.
  const programGlobals = GuardedBy.new<Pinned<Vec<[Pinned<Buf>, Pinned<LoadedProgramGlobals>]>>, never>(
    new Vec<[Pinned<Buf>, Pinned<LoadedProgramGlobals>]>(),
  );
  const programKinds = GuardedBy.new<Pinned<Vec<ProgramKind>>, never>(vecOf(filled(indices.length, ProgramKind.InAProject)));
  const afterFile = (checker: Checker, file: FileId): void => {
    const program = checker.p.files;
    const name = program.module(file).path.pretty;
    const at = byPath.get(name, program.isCaseSensitive);
    if (at === null) return;
    const path = files[indices[at]].path;
    const config = files[indices[at]].config;
    const projectOfFile = program.options.configPath;
    let isInAProject: boolean;
    switch (project.kind) {
      case ProjectKind.This:
        isInAProject = false;
        break;
      case ProjectKind.Including: {
        const rest = project.value;
        if (isSamePath(projectOfFile.bytes(), rest, program.isCaseSensitive)) {
          {
            using made = programKinds.lock();
            made.unsynchronizedValue.room[at] = ProgramKind.InNoProject;
          }
          isInAProject = false;
          break;
        }
        isInAProject = projectOfFile.length !== 0;
        break;
      }
      case ProjectKind.Nearest:
        isInAProject = projectOfFile.length !== 0;
        break;
    }
    const javascript = isJavascript(name);
    const infers = inferGlobalsIsFor(config.language.infersGlobals, javascript);
    let loadedProgramGlobals: Pinned<LoadedProgramGlobals> | null;
    if (infers && isInAProject) {
      const f = (): Pinned<LoadedProgramGlobals> => {
        using known = programGlobals.lock();
        const found = known.unsynchronizedValue.all().find(item => isSame(item[0].bytes(), projectOfFile.bytes())) ?? null;
        if (found !== null) return found[1];
        const made = pinned(LoadedProgramGlobals.new(program));
        known.unsynchronizedValue.push([projectOfFile.clone(), made]);
        return made;
      };
      loadedProgramGlobals = f();
    } else {
      loadedProgramGlobals = null;
    }
    const loadedGlobals = loadedProgramGlobals;
    let loadedProgramGlobals2: Pinned<LoadedProgramGlobals> | null;
    if (loadedGlobals !== null) {
      loadedProgramGlobals2 = !loadedGlobals.added.hasBytes(name) ? loadedGlobals : null;
    } else {
      loadedProgramGlobals2 = null;
    }
    let programGlobals2: ProgramGlobals | null;
    if (loadedProgramGlobals2 !== null) {
      const f = (it: Pinned<LoadedProgramGlobals>): ProgramGlobals | null => {
        const names = it.names;
        if (names === null) return null;
        return new ProgramGlobals(names.all(), it.checksJavascript);
      };
      programGlobals2 = f(loadedProgramGlobals2);
    } else {
      programGlobals2 = null;
    }
    const fileGlobals = new FileGlobals(programGlobals2);
    const started = context.timing.now();
    const linted = withFileAndModules(
      checker,
      file,
      path,
      config.language,
      readLibrary,
      new LintGraphGraphAsModules(context.modules),
      context.formatter,
      new FileGlobalsAsInferredGlobals(boxed(fileGlobals)),
      file2 => {
        const text = file2.hir.text;
        const parseAgain = (then: (a: File) => void): void => {
          context.parseAgain(path, text, config, then);
        };
        const options2 = pinned(
          new LintOptions(
            options.allowInlineConfig,
            options.reportUnusedDisableDirectives,
            options.wantsFixes,
            options.disablesFixes,
            options.wantsFixTexts,
            options.wantsHelp,
            options.wantsMessages,
            options.wantsPositions,
            options.wantsSuppressions,
            options.ruleFilter,
            options.jsPlugins,
            parseAgain,
            options.again,
            options.physicalPathLen,
            options.respectsEslintComments,
          ),
        );
        const result = pinned(context.linter.lint(file2, config, options2));
        if (isTooLargeForFlowAnalysis(file2)) result.messages.insert(0, tooLargeForFlowAnalysis());
        if (config.language.isOxlint) unusedDirectivesAsOxlint(result, false);
        context.promoteSuggestions(result);
        // After the first pass, only files that were fixed are linted.
        context.countRedeclarations(file2, result, !isFirstPass);
        // The type checker's errors are only known once all files are checked.
        const isReported = result.messages.length !== 0 || result.suppressed.length !== 0 || context.checksTypes;
        const text2: Pinned<Buf> | null = isReported && (context.keepsText || context.fixes()) ? Buf.of(file2.hir.text) : null;
        return [result, text2];
      },
    );
    context.timing.add(context.timing.rulesAt, started);
    // A checker task can run more than once. The last run wins.
    if (linted !== null) {
      using made = results.lock();
      made.unsynchronizedValue.room[at] = linted as [Pinned<LintResult>, Pinned<Buf> | null] | null;
      return;
    }
    if (linted === null && !checkerHir(checker, file).ranOutOfStack && checkerBound(checker, file).ranOutOfStack) {
      // It'll be linted without types. If the tree is too deep for the parser, the linter reports that itself.
      noteNotTypeChecked(context, path, NotTypeCheckedBecause.NestedTooDeeply);
      return;
    }
  };
  const commandLine = pinned(parseCommandLine([letters("--skipLibCheck")], environment.cwd.bytes()));
  const paths = mappedList<usize, Pinned<Buf>>(indices, item => Buf.of(files[item].path));
  const listed = project.kind === ProjectKind.Nearest ? Listed.new(byPath, files, indices, environment.cwd.bytes()) : null;
  // Like an editor, which is how typescript-eslint's `projectService` works.
  // typescript-eslint uses the project's own compiler. tsgolint bundles its own library files.
  // A syntax error in one file doesn't stop the others from being linted.
  const bytes =
    project.kind === ProjectKind.This || project.kind === ProjectKind.Including
      ? project.value
      : context.options.tsconfig !== null
        ? context.options.tsconfig.bytes()
        : null;
  const request = pinned(
    new Request(
      environment.cwd.bytes(),
      /* project */ bytes,
      listed !== null ? new TypedListedAsListedProjects(boxed(listed)) : null,
      /* build */ false,
      /* errors */ [],
      paths.all(),
      /* areEntryPoints */ false,
      /* scriptKinds */ [],
      /* scriptKindsByExtension */ [],
      /* conditions */ [],
      commandLine.compilerOptions.all(),
      context.options.threads,
      environment.libs,
      /* progress */ null,
      /* order */ 1,
      new PlanOptions(
        TaskSize.ByCost,
        /* discardsFirstVisits */ false,
        /* afterFileOnlyForCheckedFiles */ true,
        /* checksOnlyRequestedPaths */ true,
        /* reportsOnlyRequestedPaths */ false,
        /* timesFiles */ false,
        /* takesDefaultsOfTsc */ false,
        /* typeRootOfLastResort */ null,
        /* declarationsOfLastResort */ null,
        /* takesAotSourcesLast */ false,
        /* readsSourcesOfReferences */ true,
        /* usesProjectDirectoryAsCwd */ true,
        /* skipsFileDiagnostics */ !context.checksTypes,
        /* staysInsidePackage */ false,
        project.kind === ProjectKind.Including,
        project.kind === ProjectKind.Including,
        /* rejectsBrokenConfigurations */ project.kind === ProjectKind.Including,
        project.kind === ProjectKind.Nearest,
        /* sharesEveryFile */ true,
        /* onlyGlobals */ false,
        environment.memory,
      ),
      /* stopsLikeTsc */ false,
      /* usesTypescriptWording */ false,
      afterFile,
    ),
  );
  const provided = pinned(
    new Provided(
      alreadyRead.moved(),
      /* beforeRead */ null,
      /* scriptsOfPage */ null,
      /* keepsByteOrderMarks */ true,
      /* endsTheProcess */ false,
    ),
  );
  const [isCaseSensitive, unreadable, diagnostics, incomplete, rejectedProjects, withoutInclude]: [
    boolean,
    Pinned<Vec<Pinned<Buf>>>,
    Pinned<Records<Diagnostic>>,
    Pinned<Vec<Incomplete>>,
    Pinned<Records<RejectedProgram>>,
    Pinned<Records<WithoutInclude>>,
  ] = checkProvidedThen<
    [
      boolean,
      Pinned<Vec<Pinned<Buf>>>,
      Pinned<Records<Diagnostic>>,
      Pinned<Vec<Incomplete>>,
      Pinned<Records<RejectedProgram>>,
      Pinned<Records<WithoutInclude>>,
    ]
  >(
    request,
    provided,
    (
      report: Pinned<Report>,
    ): [
      boolean,
      Pinned<Vec<Pinned<Buf>>>,
      Pinned<Records<Diagnostic>>,
      Pinned<Vec<Incomplete>>,
      Pinned<Records<RejectedProgram>>,
      Pinned<Records<WithoutInclude>>,
    ] => [
      report.isCaseSensitive,
      report.unreadable.moved(),
      report.diagnostics.moved(),
      report.incomplete.moved(),
      report.rejectedPrograms.moved(),
      report.withoutInclude.moved(),
    ],
  );
  // The later passes of `--fix` lint some of the same files again.
  if (isFirstPass) {
    using noted = context.withoutInclude.lock();
    for (const item of withoutInclude.all()) {
      const configPath = pinned(Buf.of(driverHostToNative(item.configPath.bytes())));
      // Each kind of config loads the program for its own files.
      const known = noted.unsynchronizedValue.all().find(item => isSame(item.configPath.bytes(), configPath.bytes())) ?? null;
      if (known !== null) {
        known.requestedFiles += item.requestedFiles;
        known.loadTime = wrapU64(known.loadTime + item.loadTime);
      } else {
        // Spelled the way the caller passed it.
        const at = byPath.get(item.example.bytes(), isCaseSensitive);
        noted.unsynchronizedValue.push(
          new WithoutInclude(
            configPath.moved(),
            item.included,
            item.requestedFiles,
            at !== null ? Buf.of(files[indices[at]].path) : Buf.of(driverHostToNative(item.example.bytes())),
            item.loadTime,
          ),
        );
      }
    }
  }
  // These files belong to a project, so they don't go into the program for files that no project includes. They're
  // linted without types.
  const programKinds2 = pinned(programKinds.getMut().taken());
  for (const rejectedProject of rejectedProjects.all()) {
    for (const path of rejectedProject.files.all()) {
      const at = byPath.get(path.bytes(), isCaseSensitive);
      if (at !== null) programKinds2.room[at] = ProgramKind.ProjectRejected as ProgramKind;
    }
    noteInvalidTsconfig(context, rejectedProject);
  }
  for (const it of incomplete.all()) {
    const at = byPath.get(it.path.bytes(), isCaseSensitive);
    if (at !== null) {
      const why = it.isNestedTooDeeply ? NotTypeCheckedBecause.NestedTooDeeply : NotTypeCheckedBecause.OutOfStack;
      noteNotTypeChecked(context, files[indices[at]].path, why);
    }
  }
  const results2 = pinned(results.getMut().taken());
  // Each of these was checked and linted as an empty file. Linting it without types reports why it can't be read.
  for (const path of unreadable.all()) {
    const at = byPath.get(path.bytes(), isCaseSensitive);
    const result = at !== null ? (at < results2.length ? oneOf(results2.room, at) : null) : null;
    if (result !== null) result[0] = null as [Pinned<LintResult>, Pinned<Buf> | null] | null;
  }
  if (context.checksTypes) {
    for (const diagnostic of diagnostics.all()) {
      if (diagnostic.category !== Category.Error) continue;
      const at = byPath.get(diagnostic.path.bytes(), isCaseSensitive);
      if (at !== null) {
        const f = (at: usize): Aim<[Pinned<LintResult>, Pinned<Buf> | null]> | null => {
          if (at >= results2.length) return null;
          const result = results2.room[at];
          return result !== null
            ? new ToPlace<[Pinned<LintResult>, Pinned<Buf> | null]>(
                () => result,
                lintResult => {
                  results2.room[at] = lintResult;
                },
              )
            : null;
        };
        const lintResult = f(at);
        if (lintResult !== null) aimed<[Pinned<LintResult>, Pinned<Buf> | null]>(lintResult)[0].messages.push(typeError(diagnostic));
      }
    }
    const lintResults = results2.all();
    for (let i = 0; i < lintResults.length; i++) {
      const lintResult = lintResults[i];
      if (lintResult === null) continue;
      LintMessage.sort(lintResult[0].messages.all());
    }
  }
  return [results2, programKinds2];
}

/**
 * True if nearly all the time went into files that weren't requested: at least a thousand, and at least a hundred per
 * linted file. That happens with a `tsconfig.json` at the top of a repository when a file isn't included by its own
 * package's project.
 */
export function isOutOfProportion(program: Pinned<WithoutInclude>): boolean {
  "use inline";
  return program.included >= 1000 && program.included >= 100 * program.requestedFiles;
}

/**
 * Reports each error that stops tsgolint from building a program (`CreateProgram`) the way oxlint does: "Invalid
 * tsconfig", with TypeScript's text as the help, at TypeScript's location if it has one, otherwise in the config file
 * without a location.
 */
function noteInvalidTsconfig(context: Pinned<Context>, rejected: Pinned<RejectedProgram>): void {
  using noted = context.invalidTsconfigs.lock();
  // Each pass of `--fix` finds it again.
  const x = pinned(rejected.configPath.moved());
  if (noted.unsynchronizedValue.configPaths.all().some(other => isSame(other.bytes(), x.bytes()))) return;
  noted.unsynchronizedValue.configPaths.push(rejected.configPath.clone());
  const noted2 = noted.unsynchronizedValue.results;
  for (const diagnostic of rejected.diagnostics.all()) {
    const hasLocation = diagnostic.path.length !== 0;
    const path = driverHostToNative(hasLocation ? diagnostic.path.bytes() : rejected.configPath.bytes());
    // `GetDiagnosticMessage`: without the chained messages.
    const text = diagnostic.text.bytes();
    const text2 = cut(text, 0, indexOfCharUsize(text, 10) ?? text.length);
    let help = asUtf8(text2);
    // `enhanceHelpDiagnosticMessage`
    if (contains(text2, letters("Please remove it from your configuration.")))
      help += "\nSee https://github.com/oxc-project/tsgolint/issues/351 for more information.";
    // The `stylish`, `unix` and `json` formats don't show help text, so outside oxlint mode the message includes
    // it.
    const isOxlint = context.oxlintConfig !== null;
    const message: Pinned<LintMessage> = new LintMessage(
      { kind: RuleIdKind.Unknown, value: letters("typescript/tsconfig-error") },
      Severity.Error,
      /* message */ isOxlint ? Buf.ofText("Invalid tsconfig") : concat(letters("Invalid tsconfig: "), text2),
      /* messageId */ null,
      diagnostic.line,
      diagnostic.column,
      hasLocation ? [diagnostic.endLine, diagnostic.endColumn] : null,
      /* isFatal */ false,
      /* claim */ null,
      /* fix */ null,
      /* suggestions */ new Records<Suggestion>(),
      new Vec<Suppression>(),
      /* commentsApplyAt */ null,
      NotNumbers.default(),
      isOxlint
        ? boxed(
            new Details(
              /* firstLabel */ cowDefault_739<string, string>(stringDefault),
              /* labels */ new Vec<[[u32, u32], [u32, u32], Cow<string, string>]>(),
              { kind: CowKind.Owned, value: help },
              /* note */ cowDefault_739<string, string>(stringDefault),
              /* typescriptCode */ 0,
            ),
          )
        : null,
      /* constantHelp */ null,
      /* reported */ 0,
    );
    const fileResults = noted2.all();
    const at = positionFrom(0, fileResults.length, i => isSame(fileResults[i].path.bytes(), path));
    let at2: usize;
    if (at !== null) {
      at2 = at;
    } else {
      const text: Pinned<Buf> | null = orNull(() => driverGitRead(context.only, pathsFromNative(path).bytes()), ThrownSysErrorError);
      const base = pinned(FileResult.ignored(Buf.of(path), NOTHING));
      noted2.push(
        new FileResult(
          base.path.moved(),
          /* messages */ new Vec<Pinned<LintMessage>>(),
          base.suppressed.moved(),
          base.thrown,
          base.hadTypes,
          base.counts.copy(),
          text,
          base.lineStarts,
          base.runKeys.moved(),
          base.isFixed,
          base.fixes,
          base.fixedText,
          base.linted,
          base.deprecated,
        ),
      );
      at2 = noted2.length - 1;
    }
    const result = noted2.room[at2];
    // An error that two programs inherit from a shared base config is reported once per program.
    result.messages.push(message);
    // `SortAndDeduplicateDiagnostics`: those without a location first, sorted by text.
    mergeSortSliceBy(result.messages.all(), (a, b) => {
      const { line: x, column: x2 } = a;
      const details = a.details;
      let cow: Cow<string, string> | null;
      if (details !== null) {
        const x = details.value.help;
        const cow2: Cow<string, string> =
          x.kind === CowKind.Borrowed ? { kind: CowKind.Borrowed, value: x.value } : { kind: CowKind.Owned, value: x.value };
        cow = cow2;
      } else {
        cow = null;
      }
      const cow2 = cow;
      const { line: x3, column: x4 } = b;
      const details2 = b.details;
      let cow3: Cow<string, string> | null;
      if (details2 !== null) {
        const x = details2.value.help;
        const cow: Cow<string, string> =
          x.kind === CowKind.Borrowed ? { kind: CowKind.Borrowed, value: x.value } : { kind: CowKind.Owned, value: x.value };
        cow3 = cow;
      } else {
        cow3 = null;
      }
      return orderOf(x, x3) || orderOf(x2, x4) || orderOfOptions(cow2, cow3, (x, y) => orderOfTexts(cowDeref2(x), cowDeref2(y)));
    });
    result.counts.become(Counts.of(result.messages.all()));
  }
}

/** `Context.invalidTsconfigs` */
export class InvalidTsconfigs implements Value {
  constructor(
    /** One result per file. */
    readonly results: Pinned<Records<FileResult>>,
    /** The config files of the programs that `results` covers. */
    readonly configPaths: Pinned<Vec<Pinned<Buf>>>,
  ) {}

  static default(): InvalidTsconfigs {
    "use inline";
    return new InvalidTsconfigs(new Records<FileResult>(), new Vec<Pinned<Buf>>());
  }
}

/**
 * Converts a type checker error the way oxlint does: `typescript(TS2322)`, with the first line of the text. No comment
 * can disable it.
 */
function typeError(diagnostic: Pinned<Diagnostic>): LintMessage {
  const text = diagnostic.text.bytes();
  const end = indexOfCharUsize(text, 10) ?? text.length;
  // TypeScript strips the byte order mark, but the text checked here keeps it. It doesn't count as a character of the
  // first line.
  const hasMark = diagnostic.sourceLine === 1 && diagnostic.source.length > 0 && startsWithText(diagnostic.source.room[0], "\xef\xbb\xbf");
  const buffer = pinned(Buf.ofText(`typescript/TS${diagnostic.code}`));
  const { line, column } = diagnostic;
  const x = hasMark && line === 1;
  const { endLine: line2, endColumn: column2 } = diagnostic;
  const x2 = hasMark && line2 === 1;
  return new LintMessage(
    { kind: RuleIdKind.Unknown, value: buffer.bytes() },
    Severity.Error,
    /* message */ Buf.of(cut(text, 0, end)),
    /* messageId */ null,
    diagnostic.line,
    x ? Math.max(Math.max(column - 1, 0), 1) : column,
    [diagnostic.endLine, x2 ? Math.max(Math.max(column2 - 1, 0), 1) : column2],
    /* isFatal */ false,
    /* claim */ null,
    /* fix */ null,
    /* suggestions */ new Records<Suggestion>(),
    new Vec<Suppression>(),
    /* commentsApplyAt */ null,
    NotNumbers.default(),
    /* details */ null,
    /* constantHelp */ null,
    /* reported */ 0,
  );
}

/** True if `typeError` made `message`. */
export function isTypeError(message: Pinned<LintMessage>): boolean {
  return (
    message.messageId === null &&
    message.ruleId !== null &&
    message.ruleId.kind === RuleIdKind.Unknown &&
    startsWithText(message.ruleId.value, "typescript/TS")
  );
}

/** A file that the type checker didn't check in full. */
export class NotTypeChecked implements Value {
  constructor(
    readonly why: NotTypeCheckedBecause,
    /** As in `FileResult.path`. */
    readonly path: Pinned<Buf>,
  ) {}

  equals(notTypeChecked: NotTypeChecked): boolean {
    return this.why === notTypeChecked.why && isSame(this.path.bytes(), notTypeChecked.path.bytes());
  }

  cmp(other: NotTypeChecked): int {
    "use inline";
    const cmp = notTypeCheckedBecauseCmp(this.why, other.why);
    if (cmp === 0) return orderOfBytes(this.path.bytes(), other.path.bytes());
    return cmp;
  }
}

function notTypeCheckedBecauseCmp(self: NotTypeCheckedBecause, other: NotTypeCheckedBecause): int {
  return orderOf(self, other);
}

const enum NotTypeCheckedBecause {
  /** A query was abandoned. */
  OutOfStack,
  /** The tree is too deep for the binder, or for the parser. */
  NestedTooDeeply,
  /** `isBelowBackslash` */
  BelowBackslash,
}

function noteNotTypeChecked(context: Pinned<Context>, path: Bytes, why: NotTypeCheckedBecause): void {
  const path2 = pinned(lintPathsToNative(Buf.of(path)));
  using noted = context.notTypeChecked.lock();
  noted.unsynchronizedValue.push(new NotTypeChecked(why, path2));
}

/** The start of the warning about some files, and what stands behind their names. */
function notTypeCheckedBecauseWarning(self: NotTypeCheckedBecause): [Bytes, Bytes] {
  "use inline";
  switch (self) {
    case NotTypeCheckedBecause.OutOfStack:
      return [letters("The type checker ran out of stack in "), RULES_THAT_NEED];
    case NotTypeCheckedBecause.NestedTooDeeply:
      return [
        letters("The code is nested too deeply for the type checker in "),
        letters("\n  Rules that need type information did not run there."),
      ];
    default:
      return [THE_TYPE_CHECKER_CANNOT_READ_A_PATH_THAT, letters("\n  Rules that need type information did not run there.")];
  }
}

/** `--type-check` */
function notTypeCheckedBecauseError(self: NotTypeCheckedBecause): Bytes {
  "use inline";
  switch (self) {
    case NotTypeCheckedBecause.OutOfStack:
      return THE_TYPE_CHECKER_RAN_OUT;
    case NotTypeCheckedBecause.NestedTooDeeply:
      return THE_CODE_IS;
    default:
      return THE_TYPE_CHECKER_CANNOT_READ_THIS_FILE_BECAUSE;
  }
}

/** `Context.notTypeChecked`, without the files that couldn't be parsed, which say so themselves. */
function notTypeChecked(context: Pinned<Context>, results: Lasting<FileResult[]>): Vec<NotTypeChecked> {
  const made = context.notTypeChecked.lock();
  let noted: Pinned<Vec<NotTypeChecked>>;
  try {
    noted = pinned(made.unsynchronizedValue.taken());
  } finally {
    made.drop();
  }
  if (noted.length !== 0) {
    mergeSortSliceBy(noted.all(), (a, b) => a.cmp(b));
    noted.dedup((x, y) => x.equals(y));
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const result of results) {
      if (result.counts.fatalErrors <= 0) continue;
      set.insert(result.path.bytes());
    }
    noted.retain(it => !set.has(it.path.bytes()));
  }
  return noted.moved();
}

/** Without `--type-check`: the warnings about the files that weren't checked in full. */
export function warningsAboutNotTypeChecked(context: Pinned<Context>, results: Lasting<FileResult[]>): Vec<Pinned<Buf>> {
  if (context.checksTypes) return new Vec<Pinned<Buf>>();
  const noted = pinned(notTypeChecked(context, results));
  const all = chunkByList(noted.all(), (a, b) => a.why === b.why);
  const vec = pinned(new Vec<Pinned<Buf>>());
  vec.reserve(all.length);
  for (const item of all) {
    const [start, end] = notTypeCheckedBecauseWarning(item[0].why);
    const count = Math.min(item.length, 3);
    const examples = pinned(new Vec<Pinned<Buf>>());
    examples.reserve(count);
    for (let i = 0; i < count; i++) {
      const path = pinned(pathsFromNative(item[i].path.bytes()));
      examples.push(relativeEscaped(context.cwd, path.bytes()));
    }
    const more = item.length > 3 ? letters(", ..") : NOTHING;
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const example of examples.all()) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(example.bytes());
    }
    vec.push(concat(start, buf.bytes(), more, end));
  }
  return vec.moved();
}

/**
 * With `--type-check`, a file that wasn't checked in full has an error, as it does for `bun check`: nobody has looked for
 * its type errors. Call this once no rule runs any more.
 */
export function reportNotTypeChecked(context: Pinned<Context>, results: Lasting<FileResult[]>): void {
  if (!context.checksTypes) return;
  const noted = pinned(notTypeChecked(context, results));
  const byPath = pinned(HashMap.default2<Bytes, Pinned<Vec<Pinned<LintMessage>>>, typeof OfBytes4>(OfBytes4));
  for (const it of noted.all()) {
    const lintMessages = byPath.getOrInsertWith(it.path.bytes(), () => new Vec<Pinned<LintMessage>>());
    lintMessages.push(
      new LintMessage(
        /* ruleId */ null,
        Severity.Error,
        /* message */ Buf.of(notTypeCheckedBecauseError(it.why)),
        /* messageId */ null,
        /* line */ 1,
        /* column */ 1,
        /* end */ null,
        /* isFatal */ false,
        /* claim */ null,
        /* fix */ null,
        /* suggestions */ new Records<Suggestion>(),
        new Vec<Suppression>(),
        /* commentsApplyAt */ null,
        NotNumbers.default(),
        /* details */ null,
        /* constantHelp */ null,
        /* reported */ 0,
      ),
    );
  }
  if (byPath.rows.keys.length === 0) return;
  for (const result of results) {
    const i = byPath.find(result.path.bytes());
    const messages = i !== null ? pinned(byPath.rows.remove_6(i)) : null;
    if (messages !== null) {
      const lintMessages = messages.all();
      result.messages.splice(0, 0, vecOf(lintMessages.slice()));
      result.counts.become(Counts.of(result.messages.all()));
    }
  }
}

/**
 * The warning for a file where
 * [`File.isTooLargeForFlowAnalysis`](bun_lint::ast::File::is_too_large_for_flow_analysis) is true.
 * typescript-eslint reports nothing.
 */
function tooLargeForFlowAnalysis(): LintMessage {
  "use inline";
  return new LintMessage(
    /* ruleId */ null,
    Severity.Warn,
    /* message */ Buf.ofText(
      "This file is too large for control flow analysis. Reports from rules that need type information may be wrong or incomplete.",
    ),
    /* messageId */ null,
    /* line */ 1,
    /* column */ 1,
    /* end */ null,
    /* isFatal */ false,
    /* claim */ null,
    /* fix */ null,
    /* suggestions */ new Records<Suggestion>(),
    new Vec<Suppression>(),
    /* commentsApplyAt */ null,
    NotNumbers.default(),
    /* details */ null,
    /* constantHelp */ null,
    /* reported */ 0,
  );
}

/** The state of ESLint's `verifyAndFix` loop for one file. */
class Fixing implements Value {
  constructor(
    /** `null` means the text on disk. */
    public current: Pinned<Buf> | null,
    public previous: Pinned<Buf> | null,
    public passes: usize,
    public isFixed: boolean,
    /** Number of fixes applied to get `current`. */
    public fixes: usize,
    /** No more fixes are applied. Only the messages for `current` are still needed. */
    public isDone: boolean,
    /** The rules whose fixes the last pass applied, then `isFixed` and `fixes` as they were before that pass. */
    public lastPass: [Pinned<Vec<RuleId>>, boolean, usize] | null,
    /** `LintResult.toleratedErrors` of `previous`. */
    public toleratedBefore: usize,
  ) {}

  moved(): Fixing {
    return new Fixing(this.current, this.previous, this.passes, this.isFixed, this.fixes, this.isDone, this.lastPass, this.toleratedBefore);
  }

  become(this: Pinned<Fixing>, other: Fixing): void {
    this.current = other.current;
    this.previous = other.previous;
    this.passes = other.passes;
    this.isFixed = other.isFixed;
    this.fixes = other.fixes;
    this.isDone = other.isDone;
    this.lastPass = other.lastPass;
    this.toleratedBefore = other.toleratedBefore;
  }
}

/** Lints `files` with types. `null` for a file that has to be linted without them. */
export function lint(
  context: Pinned<Context>,
  environment: Pinned<Environment>,
  files: Lasting<Typed[]>,
  onCircularFixes: (a: Bytes) => void,
): Vec<Pinned<FileResult> | null> {
  const done = mappedList<Typed, Pinned<FileResult> | null>(files, item => null);
  const states = pinned(new Records<Fixing>());
  states.reserve(files.length);
  for (const file of files) {
    const text = file.text;
    states.push(
      new Fixing(
        /* current */ text !== null ? text.clone() : null,
        /* previous */ null,
        /* passes */ 0,
        /* isFixed */ false,
        /* fixes */ 0,
        /* isDone */ false,
        /* lastPass */ null,
        /* toleratedBefore */ 0,
      ),
    );
  }
  const end = files.length;
  const vec = pinned(new Vec<usize>());
  for (let item = 0; item < end; item++) {
    const path = files[item].path;
    const belowBackslash = isBelowBackslash(path);
    if (belowBackslash) noteNotTypeChecked(context, path, NotTypeCheckedBecause.BelowBackslash);
    if (belowBackslash) continue;
    vec.push(item);
  }
  let pending = vec;
  const contextFiles = context.only;
  const staged =
    contextFiles !== null
      ? pinned(contextFiles.alreadyRead(true))
      : pinned(HashMap.default2<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>(OfBuf));
  // Also add each staged text under the path the file is linted as, which may contain a symlink.
  for (const file of files) {
    const f = (file: Typed): [Pinned<Buf>, Pinned<Buf>] | null => {
      const files = context.only;
      if (files === null) return null;
      const stagedText = files.stagedText(file.path);
      if (stagedText === null) return null;
      const text = pinned(Buf.of(stagedText));
      return [driverHostFromNative(file.path), asRead(file.path, text, true)];
    };
    const buf = f(file);
    if (buf === null) continue;
    const [k, v] = buf;
    staged.insert_4<Pinned<Buf>>(k, v);
  }
  let isFirstPass: boolean = true;
  while (pending.length !== 0) {
    const fixings = states.all();
    const count = Math.min(fixings.length, files.length);
    const iterator = pinned(staged.cloneBuf().intoIter());
    const map = pinned(HashMap.default2<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [k, v] = next;
      map.insert_4<Pinned<Buf>>(k, v);
    }
    for (let i = 0; i < count; i++) {
      const f = ([state, file]: [Pinned<Fixing>, Typed]): [Pinned<Buf>, Pinned<Buf>] | null => {
        const native = pinned(driverHostFromNative(file.path));
        const current = state.current;
        const buf: Pinned<Buf> | null = current !== null ? current.clone() : null;
        if (buf === null) return null;
        return [native, buf];
      };
      const buf = f([fixings[i], files[i]]);
      if (buf === null) continue;
      const [k, v] = buf;
      map.insert_4<Pinned<Buf>>(k, v);
    }
    const linted = pinned(checkAndLint(context, environment, files, pending.all(), map, isFirstPass));
    isFirstPass = false;
    const next = pinned(new Vec<usize>());
    const all = pending.all();
    const lintResults = linted.all();
    const count2 = Math.min(all.length, lintResults.length);
    for (let i = 0; i < count2; i++) {
      const index = all[i];
      const linted = lintResults[i];
      const file = files[index];
      const state = states.room[index];
      const current = state.current;
      let result: Pinned<LintResult>;
      let text: Pinned<Buf> | null;
      if (linted !== null) {
        result = linted[0];
        text = linted[1];
      } else if (linted === null && current !== null) {
        // It was in a program before it was fixed.
        result = context.verifyPass(file.path, current.bytes(), file.config, state.previous !== null);
        text = current.clone();
      } else {
        continue;
      }
      // Revert the last pass's fixes.
      if (breaksSyntax(result, state.toleratedBefore)) {
        const before = state.previous;
        state.previous = null as Pinned<Buf> | null;
        const old = state.lastPass;
        state.lastPass = null as [Pinned<Vec<RuleId>>, boolean, usize] | null;
        if (before !== null && old !== null) {
          const [rules, wasFixed, fixes] = old;
          context.noteBrokenFixes(file.path, rules);
          state.become(
            new Fixing(
              /* current */ before,
              /* previous */ null,
              /* passes */ 0,
              /* isFixed */ wasFixed,
              fixes,
              /* isDone */ true,
              /* lastPass */ null,
              /* toleratedBefore */ 0,
            ),
          );
          next.push(index);
          continue;
        }
      }
      const finish = (lintResult: Pinned<LintResult>, text: Pinned<Buf> | null, [isFixed, fixes]: [boolean, usize]): void => {
        // Without a text there's nothing to write.
        const isFixed2 = isFixed && text !== null;
        const result = pinned(
          context.result(lintPathsToNative(Buf.of(file.path)), lintResult, text ?? pinned(new Buf()), isFixed2, file.config),
        );
        result.hadTypes = true;
        result.fixes = isFixed2 ? fixes : 0;
        done.room[index] = result;
      };
      const hasFixes = context.fixesFile(file.path) && !state.isDone && result.messages.all().some(x => x.fix !== null);
      if (!(hasFixes && text !== null)) {
        const old = state.current;
        state.current = null as Pinned<Buf> | null;
        const text2 = old ?? text;
        finish(result, text2, [state.isFixed, state.fixes]);
        continue;
      }
      state.passes++;
      if (file.config.language.isOxlint) orderFixesAsOxlint(result.messages.all());
      const wasRejected = result.messages.all().some(x => x.isFatal);
      const messages = pinned(result.messages.taken());
      const fixed = applyFixes(text.bytes(), messages, message => context.shouldFix(message));
      result.messages.become(fixed.remaining);
      // They're sorted by location now, so put them back in reported order.
      if (file.config.language.isOxlint) sortSliceByKey(result.messages.all(), it => it.reported, u32Cmp);
      if (!fixed.isFixed) {
        const old = state.current;
        state.current = null as Pinned<Buf> | null;
        const text: Pinned<Buf> | null = old ?? fixed.output;
        finish(result, text, [state.isFixed, state.fixes]);
        continue;
      }
      // oxlint only runs one fix pass.
      if (file.config.language.isOxlint) {
        // If oxc already rejected the file, tsgolint's fixes are kept anyway.
        if (
          !wasRejected &&
          !context.parses(file.path, fixed.output.bytes(), file.config) &&
          context.parses(file.path, text.bytes(), file.config)
        ) {
          context.noteBrokenFixes(file.path, fixed.applied);
          const fileText = file.text;
          state.become(
            new Fixing(
              /* current */ fileText !== null ? fileText.clone() : null,
              /* previous */ null,
              /* passes */ 0,
              /* isFixed */ false,
              /* fixes */ 0,
              /* isDone */ true,
              /* lastPass */ null,
              /* toleratedBefore */ 0,
            ),
          );
          next.push(index);
          continue;
        }
        finish(result, pinned(text.clone()), [true, fixed.count]);
        const done2 = done.room[index];
        if (done2 !== null) done2.fixedText = fixed.output;
        continue;
      }
      state.lastPass = [fixed.applied, state.isFixed, state.fixes];
      state.isFixed = true;
      state.fixes += fixed.count;
      const twoPassesAgo = state.previous;
      state.previous = text.clone();
      state.toleratedBefore = result.toleratedErrors;
      const isCircular = state.passes > 1 && twoPassesAgo !== null && isSame(twoPassesAgo.bytes(), fixed.output.bytes());
      if (isCircular) onCircularFixes(file.path);
      state.current = fixed.output;
      state.isDone = isCircular || state.passes >= MAX_AUTOFIX_PASSES;
      next.push(index);
    }
    pending = next;
  }
  return done.moved();
}
