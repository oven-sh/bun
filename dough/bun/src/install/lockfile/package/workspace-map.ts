"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { unfailing, unreachable } from "../../../../rust/core.ts";
import { formatted } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { aim } from "../../../../rust/pointers.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { UPDATE_PACKAGE_JSON_AND_INSTALL_WITH_MANAGER_WITH_UPDATES_TABLE } from "../../../ahead.ts";
import { type ArrayJSON, type EArray, jsonValueAsStr } from "../../../ast/e.ts";
import { DataKind, type Expr } from "../../../ast/expr.ts";
import { LOC_EMPTY, type Loc, type Log, type Source } from "../../../ast/index.ts";
import { storeRefGet, storeRefGet2 } from "../../../ast/nodes.ts";
import { ThrownErrorError } from "../../../bun-core/error.ts";
import { escapeControlCharsFmt_BStr } from "../../../bun-core/fmt.ts";
import { withoutTrailingSlash } from "../../../bun-core/index.ts";
import { ENABLE_ANSI_COLORS_STDERR } from "../../../bun-core/output.ts";
import { order } from "../../../bun-core/string/immutable.ts";
import { MAX_PATH_BYTES, zStrIsEmpty } from "../../../bun-core/util.ts";
import { StringArrayHashMap } from "../../../collections/array-hash-map.ts";
import { dropGlobWalkerIteratorSyscallAccessorFalse, dropGlobWalkerSyscallAccessorFalse } from "../../../common/members.ts";
import { ThrownNameTooLong } from "../../../common/records.ts";
import { SystemErrno } from "../../../errno/linux-errno.ts";
import {
  GlobWalker,
  GlobWalkerIteratorDirEntryAccessorFalse,
  type SyscallAccessor,
  type SyscallDirIter,
  type WorkItem,
} from "../../../glob/glob-walker.ts";
import { detectGlobSyntax } from "../../../glob/index.ts";
import { Dots, Shape, matchPrepared } from "../../../glob/matcher.ts";
import {
  ErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  equalsError,
  errorFromErrorError,
  errorFrom_391,
  errorName,
} from "../../error.ts";
import type { Lockfile } from "../../lockfile.ts";
import { valueLocOf } from "../package.ts";
import { lockfileListsWorkspacePath } from "../pruned-workspaces.ts";
import { exitOnEmptyPackageJson } from "../../package-manager/install-with-manager.ts";
import { GetJSONOptions, type WorkspacePackageJSONCache, getResultUnwrap } from "../../package-manager/workspace-package-jsoncache.ts";
import { negatedWorkspacesExcludes, negatedWorkspacesTake, workspacesEntry } from "../../package-manager/workspace-selection.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { arrayItemLoc } from "../../../parsers/json.ts";
import { basename, bunPathsComponents, dirname, dirnameOrRoot, isAbsolute } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import type { HeapBackend } from "../../../paths/path-backend.ts";
import { fromPortable } from "../../../paths/portable.ts";
import { FileSystem } from "../../../resolver/index.ts";
import type { Dir } from "../../../sys/dir.ts";
import { type SysErrorError, ThrownSysErrorError } from "../../../sys/error.ts";
import { FromFrom, getcwd } from "../../../sys/index.ts";

const IGNORED_PATHS_TABLE: Lasting<Bytes[]> = [letters("node_modules"), letters(".git"), letters("CMakeFiles")];

export class WorkspaceMap implements Value {
  constructor(
    readonly map: Inline<Pinned<StringArrayHashMap<Pinned<Entry>>>>,
    /** Relative dirs of nameless members that declare dependencies, for `warnSkipped`. */
    readonly skippedWithDependencies: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  become(this: Pinned<WorkspaceMap>, other: WorkspaceMap): void {
    this.map.become(other.map);
    this.skippedWithDependencies.become(other.skippedWithDependencies);
  }

  static init(): WorkspaceMap {
    "use inline";
    return new WorkspaceMap(StringArrayHashMap.default2(), new Vec<Bytes>());
  }

  warnSkipped(this: Pinned<WorkspaceMap>, log: Log): void {
    for (const dir of this.skippedWithDependencies.all()) {
      log.addWarningFmt(
        null,
        LOC_EMPTY,
        `skipping workspace "${formatted(f => escapeControlCharsFmt_BStr(dir, f))}": package.json has no "name"`,
      );
    }
  }

  keys(this: Pinned<WorkspaceMap>): Lasting<Bytes[]> {
    return this.map.inner.getKeys();
  }

  values(this: Pinned<WorkspaceMap>): Lasting<Pinned<Entry>[]> {
    "use inline";
    return this.map.inner.getValues<Pinned<Entry>, Vec<Pinned<Entry>>, Pinned<Entry>>();
  }

  /**
   * Mark the workspaces listed in the root manifest's `workspaces.selfContained`
   * (by relative path or by package name) as self-contained. Returns the entries
   * that matched no workspace, for the caller to warn about.
   */
  markSelfContained(this: Pinned<WorkspaceMap>, list: Lasting<Bytes[]>): Vec<Bytes> {
    const keys = pinned(vecOf(this.map.inner.getKeys().map(x => kept(x))));
    const matched = pinned(vecOf(filled(list.length, false)));
    const all = this.map.inner.valuesMut();
    for (let i = 0; i < all.length; i++) {
      const entry = all[i];
      const path = withoutTrailingSlash(keys.room[i]);
      for (let j = 0; j < list.length; j++) {
        const rest = withoutTrailingSlash(list[j]);
        const prefix = stripPrefix(rest, "./") ?? rest;
        if (isSame(prefix, path) || isSame(prefix, entry.name)) {
          entry.hoistingLimits = true;
          matched.room[j] = true;
        }
      }
    }
    const matchedAll = matched.all();
    const count = Math.min(list.length, matchedAll.length);
    const vec = pinned(new Vec<Bytes>());
    for (let i = 0; i < count; i++) {
      const item = list[i];
      const m = matchedAll[i];
      if (m) continue;
      vec.push(item);
    }
    return vec.moved();
  }

  count(this: Pinned<WorkspaceMap>): usize {
    return this.map.inner.count();
  }

  get(this: Pinned<WorkspaceMap>, key: Bytes): Pinned<Entry> | null {
    return this.map.get(key);
  }

  /** `key` is the member's directory relative to the workspace root. */
  insert(this: Pinned<WorkspaceMap>, key: Bytes, value: Pinned<Entry>): void {
    "use inline";
    const entry = pinned(this.map.getOrPut(key, Entry.default));
    if (!entry.foundExisting) aim<Bytes>(entry.keyPtr, kept(key));
    entry.valuePtr.become(value);
  }

  /**
   * `"workspaces"` is an array, or an object with a `"packages"` array. Any other value means no
   * workspaces.
   */
  processManifest(
    this: Pinned<WorkspaceMap>,
    jsonCache: Pinned<WorkspacePackageJSONCache>,
    log: Log,
    manifest: Expr,
    source: Pinned<Source>,
    missingWorkspace: MissingWorkspace,
  ): u32 | ThrownInstallErrorError {
    const q = manifest.asProperty(letters("workspaces"));
    const names = q !== null ? (q.expr.isArray() ? q : q.expr.asProperty(letters("packages"))) : null;
    if (names === null) return 0;
    const arr = namesArrayFromExpr(names.expr, valueLocOf(source, names.loc));
    if (arr === null) return 0;
    const result = this.processNamesArray(jsonCache, log, arr, source, names.loc, missingWorkspace);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }

  processNamesArray(
    this: Pinned<WorkspaceMap>,
    jsonCache: Pinned<WorkspacePackageJSONCache>,
    log: Log,
    arr: NamesArray,
    source: Pinned<Source>,
    loc: Loc,
    missingWorkspace: MissingWorkspace,
  ): u32 | ThrownInstallErrorError {
    const itemCount = namesArrayLen(arr);
    if (itemCount === 0) return 0;
    const origMsgsLen = log.msgs.length;
    const workspaceGlobs = pinned(new Vec<Bytes>());
    const negated = pinned(new Vec<Bytes>());
    const rootDir = packageJsonDir(source);
    for (let i = 0; i < itemCount; i++) {
      const inputPath = namesArrayItemStr(arr, i);
      if (inputPath === null) {
        if (ENABLE_ANSI_COLORS_STDERR[0]) {
          log.addErrorFmt<Pinned<Source> | null>(
            source,
            namesArrayItemLoc(arr, source, i),
            'Workspaces expects an array of strings, like:\n  \u001b[0m\u001b[32m"workspaces"\u001b[0m: [\n    \u001b[32m"path/to/package"\u001b[0m\n  ]',
          );
        } else {
          log.addErrorFmt<Pinned<Source> | null>(
            source,
            namesArrayItemLoc(arr, source, i),
            'Workspaces expects an array of strings, like:\n  "workspaces": [\n    "path/to/package"\n  ]',
          );
        }
        return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageJSON });
      }
      if (
        inputPath.length === 0 ||
        (inputPath.length === 1 && inputPath[0] === ch(".")) ||
        isText(inputPath, "./") ||
        isText(inputPath, ".\\")
      )
        continue;
      const entry = cowDeref_U8s(workspacesEntry(inputPath));
      if (detectGlobSyntax(entry)) {
        if (!negatedWorkspacesTake(negated, inputPath)) workspaceGlobs.push(kept(entry));
        continue;
      }
      const entry2 = cowDeref_U8s(fromPortable(entry));
      let dir: Pinned<GenericPath<Pinned<HeapBackend>>> = GenericPath.new();
      let absPackageJsonPath: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
      try {
        absPackageJsonPath = GenericPath.resolve([rootDir, entry2, letters("package.json")]).checkLen();
      } catch (e) {
        if (!(e instanceof ThrownNameTooLong)) throw e;
        absPackageJsonPath = e;
      }
      let processed: Pinned<Entry> | null | ThrownInstallErrorError;
      if (!(absPackageJsonPath instanceof ThrownNameTooLong)) {
        const absDir = dirnameOrRoot(absPackageJsonPath.asSlice());
        dir = GenericPath.relative(rootDir, absDir).intoPortable();
        // skip root package.json
        if (zStrIsEmpty(dir.asSlice())) continue;
        processed = processWorkspaceName(this, jsonCache, absPackageJsonPath.asSlice(), dir.asSlice(), log, missingWorkspace);
      } else {
        processed = new ThrownInstallErrorError(errorFrom_391());
      }
      if (processed instanceof ThrownInstallErrorError) {
        const err = processed.error;
        if (equalsError(err, { kind: ErrorKind.Sys, value: SystemErrno.ENOENT })) {
          let tolerated: boolean;
          switch (missingWorkspace.kind) {
            case MissingWorkspaceKind.Skip:
            case MissingWorkspaceKind.SkipEmptyToo:
              tolerated = true;
              break;
            case MissingWorkspaceKind.Error:
              tolerated = false;
              break;
            case MissingWorkspaceKind.SkipIfInLockfile: {
              const lockfile = missingWorkspace.value;
              tolerated = lockfileListsWorkspacePath(lockfile, dir.asSlice());
              break;
            }
          }
          if (tolerated) continue;
        }
        if (
          equalsError(err, { kind: ErrorKind.Sys, value: SystemErrno.EISDIR }) ||
          equalsError(err, { kind: ErrorKind.Sys, value: SystemErrno.EPERM }) ||
          equalsError(err, { kind: ErrorKind.Sys, value: SystemErrno.ENOENT })
        ) {
          const loc = namesArrayItemLoc(arr, source, i);
          log.addErrorFmt<Pinned<Source> | null>(
            source,
            loc,
            `Workspace not found "${formatted(f => escapeControlCharsFmt_BStr(inputPath, f))}"`,
          );
        } else {
          const cwdBuf = pinned(Buf.filled(MAX_PATH_BYTES, 0));
          const cwdLen: usize = unfailing(() => getcwd(cwdBuf.bytes()), ThrownSysErrorError);
          const loc = namesArrayItemLoc(arr, source, i);
          log.addErrorFmt<Pinned<Source> | null>(
            source,
            loc,
            `${errorName(err)} reading package.json for workspace package "${formatted(f => escapeControlCharsFmt_BStr(inputPath, f))}" from "${asUtf8(cut(cwdBuf.room, 0, cwdLen))}"`,
          );
        }
        continue;
      }
      const workspaceEntry = processed;
      if (workspaceEntry === null) continue;
      this.insert(dir.asSlice(), workspaceEntry);
    }
    if (workspaceGlobs.length > 0) {
      for (const userPattern of workspaceGlobs.all()) {
        const self = pinned(GenericPath.join([userPattern, letters("package.json")]));
        const globPattern = self.asSlice();
        let globWalkers: Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>> | ThrownSysErrorError;
        try {
          globWalkers = GlobWalker.initWithCwdSyscallAccessor(
            globPattern,
            rootDir,
            false,
            false,
            false,
            false,
            true,
            ignoredWorkspacePaths,
          );
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        let walker: Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>>;
        if (!(globWalkers instanceof ThrownSysErrorError)) {
          const w = globWalkers;
          let wLives = true;
          try {
            w.getFollowMatchedSymlinks();
            wLives = false;
            walker = w;
          } finally {
            if (wLives) dropGlobWalkerSyscallAccessorFalse(w);
          }
        } else {
          return new ThrownInstallErrorError(addGlobError(log, source, loc, userPattern, rootDir, globWalkers.error));
        }
        try {
          const iter = pinned(
            GlobWalkerIteratorDirEntryAccessorFalse.new<
              SyscallAccessor,
              Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>,
              Pinned<Dir>,
              SyscallDirIter
            >(walker),
          );
          let iterLives = true;
          try {
            let x: true | ThrownSysErrorError;
            try {
              x = iter.initDir();
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              return new ThrownInstallErrorError(errorFromErrorError(e.error));
            }
            if (x instanceof ThrownSysErrorError) {
              return new ThrownInstallErrorError(addGlobError(log, source, loc, userPattern, rootDir, x.error));
            }
            for (;;) {
              let r: Bytes | null | ThrownSysErrorError;
              try {
                r = iter.next_2();
              } catch (e) {
                if (!(e instanceof ThrownErrorError)) throw e;
                return new ThrownInstallErrorError(errorFromErrorError(e.error));
              }
              if (!(!(r instanceof ThrownSysErrorError) && r !== null)) {
                if (!(r instanceof ThrownSysErrorError) && r === null) break;
                if (!(r instanceof ThrownSysErrorError)) unreachable();
                return new ThrownInstallErrorError(addGlobError(log, source, loc, userPattern, rootDir, r.error));
              }
              // The walk of an absolute pattern starts at its first wildcard, so it cannot
              // see symlinks in the part of the path before that.
              const isBehindLink = !isAbsolute(userPattern) ? iter.followedLink() : null;
              const entryDir = dirnameOrRoot(r);
              if (negatedWorkspacesExcludes(negated, entryDir)) continue;
              let absPackageJsonPath: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
              try {
                absPackageJsonPath = GenericPath.resolve([rootDir, entryDir, letters("package.json")]).checkLen();
              } catch (e) {
                if (!(e instanceof ThrownNameTooLong)) throw e;
                absPackageJsonPath = e;
              }
              let processed: [Pinned<GenericPath<Pinned<HeapBackend>>>, Pinned<Entry> | null] | ThrownInstallErrorError;
              if (!(absPackageJsonPath instanceof ThrownNameTooLong)) {
                const absDir = dirnameOrRoot(absPackageJsonPath.asSlice());
                const dir = pinned(GenericPath.relative(rootDir, absDir).intoPortable());
                // Skip the root package.json, which `**` or `../*` can match again.
                if (zStrIsEmpty(dir.asSlice())) continue;
                const workspaceName = processWorkspaceName(
                  this,
                  jsonCache,
                  absPackageJsonPath.asSlice(),
                  dir.asSlice(),
                  log,
                  missingWorkspace,
                );
                let e: ThrownInstallErrorError;
                if (workspaceName instanceof ThrownInstallErrorError) {
                  e = workspaceName;
                  processed = e;
                } else {
                  processed = [dir, workspaceName];
                }
              } else {
                processed = new ThrownInstallErrorError(errorFrom_391());
              }
              if (processed instanceof ThrownInstallErrorError) {
                const err = processed.error;
                if (equalsError(err, { kind: ErrorKind.Sys, value: SystemErrno.ENOENT })) continue;
                const entryBase = basename(r);
                log.addErrorFmt<Pinned<Source> | null>(
                  source,
                  LOC_EMPTY,
                  `${errorName(err)} reading package.json for workspace package "${formatted(f => escapeControlCharsFmt_BStr(entryDir, f))}" from "${formatted(f => escapeControlCharsFmt_BStr(entryBase, f))}"`,
                );
                continue;
              }
              const [workspacePath, workspaceEntry] = processed;
              if (workspaceEntry === null) continue;
              this.insert(
                workspacePath.asSlice(),
                new Entry(
                  workspaceEntry.name,
                  workspaceEntry.version,
                  workspaceEntry.hoistingLimits,
                  workspaceEntry.unsupportedHoistingLimits,
                  isBehindLink,
                ),
              );
            }
          } finally {
            if (iterLives) dropGlobWalkerIteratorSyscallAccessorFalse(iter);
          }
        } finally {
          dropGlobWalkerSyscallAccessorFalse(walker);
        }
      }
    }
    if (origMsgsLen !== log.msgs.length) return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
    // Sort the names for determinism
    this.map.inner.sort((keys, values, a, b) => order(values[a].name, values[b].name) === -1);
    return this.count() >>> 0;
  }

  /**
   * Returns true if `processNamesArray` would make `absDir` a workspace, given that
   * `absDir` has a named package.json. It never reads the disk, so `**` also matches through a
   * symlink.
   */
  static lists(arr: NamesArray, source: Pinned<Source>, absDir: Bytes): boolean {
    const rootDir = packageJsonDir(source);
    const self = pinned(GenericPath.relative(rootDir, absDir).intoPortable());
    const dir = self.asSlice();
    if (dir.length === 0) return false;
    const negated = pinned(new Vec<Bytes>());
    let matched: boolean = false;
    const end = namesArrayLen(arr);
    for (let i = 0; i < end; i++) {
      const inputPath = namesArrayItemStr(arr, i);
      if (inputPath === null) return false;
      const entry = cowDeref_U8s(workspacesEntry(inputPath));
      if (detectGlobSyntax(entry)) {
        if (!negatedWorkspacesTake(negated, inputPath)) matched = matched || globLists(entry, dir, absDir);
        continue;
      }
      // A workspace listed by its exact path is a member even if a negated pattern matches.
      const abs = pinned(GenericPath.resolve([rootDir, cowDeref_U8s(fromPortable(entry))]));
      const self2 = pinned(GenericPath.relative(rootDir, abs.asSlice()).intoPortable());
      if (isSame(self2.asSlice(), dir)) return true;
    }
    return matched && !negatedWorkspacesExcludes(negated, dir);
  }
}

export class Entry implements Value {
  constructor(
    public name: Bytes,
    public version: Bytes | null,
    /**
     * `"installConfig": { "hoistingLimits": "workspaces" }` — this workspace's
     * node_modules must be self-contained (see `Lockfile.selfContainedWorkspaces`).
     */
    public hoistingLimits: boolean,
    /**
     * An `installConfig.hoistingLimits` value other than "workspaces" or "none", kept so
     * the caller can warn about it (outside `processNamesArray`'s log window).
     */
    public unsupportedHoistingLimits: Bytes | null,
    /**
     * Whether the glob walk followed a symlink to reach this workspace's folder. `null` means no
     * walk could tell, so the code that needs the answer has to check the disk.
     */
    public isBehindLink: boolean | null,
  ) {}

  become(this: Pinned<Entry>, other: Entry): void {
    this.name = other.name;
    this.version = other.version;
    this.hoistingLimits = other.hoistingLimits;
    this.unsupportedHoistingLimits = other.unsupportedHoistingLimits;
    this.isBehindLink = other.isBehindLink;
  }

  static default(): Pinned<Entry> {
    return Entry.default2();
  }

  static default2(): Entry {
    return new Entry(
      /* name */ NOTHING,
      /* version */ null,
      /* hoistingLimits */ false,
      /* unsupportedHoistingLimits */ null,
      /* isBehindLink */ null,
    );
  }
}

export const enum NamesArrayKind {
  Mutable,
  Immutable,
}
export type NamesArray =
  | { readonly kind: NamesArrayKind.Mutable; readonly value: EArray }
  | { readonly kind: NamesArrayKind.Immutable; readonly first: ArrayJSON; readonly second: Loc };

export function namesArrayFromExpr(expr: Expr, valueLoc: Loc): NamesArray | null {
  const data = expr.data;
  if (data.kind === DataKind.EArray) {
    const arr = data.value;
    return { kind: NamesArrayKind.Mutable, value: storeRefGet<EArray>(arr) };
  }
  if (data.kind === DataKind.EArrayJSON) {
    const arr = data.value;
    return { kind: NamesArrayKind.Immutable, first: storeRefGet2<ArrayJSON>(arr), second: valueLoc };
  }
  return null;
}

function namesArrayLen(self: NamesArray): usize {
  if (self.kind === NamesArrayKind.Mutable) return self.value.items.length;
  return self.first.items().length;
}

function namesArrayItemStr(self: NamesArray, i: usize): Bytes | null {
  if (self.kind === NamesArrayKind.Mutable) return self.value.slice()[i].asString();
  const arr = self.first;
  return jsonValueAsStr(arr.items()[i]);
}

function namesArrayItemLoc(self: NamesArray, source: Pinned<Source>, i: usize): Loc {
  if (self.kind === NamesArrayKind.Mutable) return self.value.slice()[i].loc;
  const arrayLoc = self.second;
  return arrayItemLoc(cowDeref_U8s(source.contents), arrayLoc, i) ?? arrayLoc;
}

export const enum MissingWorkspaceKind {
  Error,
  Skip,
  SkipIfInLockfile,
  /**
   * Like `Skip`, and also skips a workspace whose package.json is empty. `bun install` exits on
   * an empty package.json, but runtime auto-install must let the running program continue.
   */
  SkipEmptyToo,
}
export type MissingWorkspace =
  | { readonly kind: MissingWorkspaceKind.Error }
  | { readonly kind: MissingWorkspaceKind.Skip }
  | { readonly kind: MissingWorkspaceKind.SkipIfInLockfile; readonly value: Lockfile }
  | { readonly kind: MissingWorkspaceKind.SkipEmptyToo };

/**
 * Returns `null` if there's no usable `"name"`. Nothing could link to or resolve such a workspace,
 * so it's skipped, like in pnpm and npm.
 */
function processWorkspaceName(
  workspaceNames: Pinned<WorkspaceMap>,
  jsonCache: Pinned<WorkspacePackageJSONCache>,
  absPackageJsonPath: Bytes,
  dir: Bytes,
  log: Log,
  missingWorkspace: MissingWorkspace,
): Pinned<Entry> | null | ThrownInstallErrorError {
  const workspaceJson = getResultUnwrap(jsonCache.getWithPath(log, absPackageJsonPath, new GetJSONOptions(false, true)));
  if (workspaceJson instanceof ThrownInstallErrorError) return workspaceJson;
  if (cowDeref_U8s(workspaceJson.source.contents).length === 0) {
    if (missingWorkspace.kind === MissingWorkspaceKind.SkipEmptyToo) return null;
    exitOnEmptyPackageJson(absPackageJsonPath);
  }
  // Scratch arena for `asStringCloned`;
  // results are immediately boxed so the bump can drop at scope exit.
  const nameExpr = workspaceJson.root.get(letters("name"));
  let name: Bytes | null;
  if (nameExpr !== null) {
    const stringCloned = nameExpr.asStringCloned();
    name = stringCloned !== null && stringCloned.length !== 0 ? stringCloned : null;
  } else {
    name = null;
  }
  if (name === null) {
    const json = workspaceJson.root;
    const declaresDependencies = UPDATE_PACKAGE_JSON_AND_INSTALL_WITH_MANAGER_WITH_UPDATES_TABLE.some(x => {
      const expr = json.get(x.prop);
      return expr !== null && expr.propertyCount() > 0;
    });
    // Overlapping patterns match the same directory more than once.
    const skipped = workspaceNames.skippedWithDependencies;
    if (declaresDependencies && !skipped.all().some(x => isSame(x, dir))) skipped.push(kept(dir));
    return null;
  }
  const workspaceJsonLetters = workspaceJson.root.get(letters("installConfig"));
  const h = workspaceJsonLetters !== null ? workspaceJsonLetters.get(letters("hoistingLimits")) : null;
  let hoistingLimits: Bytes | null;
  if (h !== null) {
    // present but not a string
    const v = h.asStringCloned();
    hoistingLimits = v !== null ? kept(v) : letters("<non-string>");
  } else {
    hoistingLimits = null;
  }
  const bytes = kept(name);
  const x = hoistingLimits !== null && isText(hoistingLimits, "workspaces");
  let unsupportedHoistingLimits: Bytes | null;
  if (hoistingLimits !== null && !(isText(hoistingLimits, "workspaces") || isText(hoistingLimits, "none"))) {
    // "none" is yarn's default: no limit, which is how every workspace hoists
    unsupportedHoistingLimits = hoistingLimits;
  } else {
    unsupportedHoistingLimits = null;
  }
  let version: Bytes | null;
  block: {
    const versionExpr = workspaceJson.root.get(letters("version"));
    if (versionExpr !== null) {
      const versionExprVersion = versionExpr.asStringCloned();
      if (versionExprVersion !== null) {
        version = kept(versionExprVersion);
        break block;
      }
    }
    version = null;
    break block;
  }
  const entry = pinned(new Entry(/* name */ bytes, version, /* hoistingLimits */ x, unsupportedHoistingLimits, /* isBehindLink */ null));
  return entry;
}

/** The absolute directory that the `workspaces` of `source` are relative to. */
export function packageJsonDir(source: Pinned<Source>): Bytes {
  "use inline";
  return dirname(source.path.text) ?? FileSystem.get().topLevelDir();
}

/** `err.path` is relative to `rootDir`, or absolute when the pattern is. */
function addGlobError(
  log: Log,
  source: Pinned<Source>,
  loc: Loc,
  userPattern: Bytes,
  rootDir: Bytes,
  err: Pinned<SysErrorError>,
): InstallErrorError {
  "use cold";
  const failedPath = pinned(GenericPath.resolve([rootDir, err.path]));
  if (ENABLE_ANSI_COLORS_STDERR[0]) {
    log.addErrorFmt<Pinned<Source> | null>(
      source,
      loc,
      `Failed to run workspace pattern \u001b[1m${formatted(f => escapeControlCharsFmt_BStr(userPattern, f))}\u001b[0m: \u001b[1m${asUtf8(err.getName())}\u001b[0m (${FromFrom(err.syscall)} "${formatted(f => escapeControlCharsFmt_BStr(failedPath.asSlice(), f))}")`,
    );
  } else {
    log.addErrorFmt<Pinned<Source> | null>(
      source,
      loc,
      `Failed to run workspace pattern ${formatted(f => escapeControlCharsFmt_BStr(userPattern, f))}: ${asUtf8(err.getName())} (${FromFrom(err.syscall)} "${formatted(f => escapeControlCharsFmt_BStr(failedPath.asSlice(), f))}")`,
    );
  }
  return { kind: ErrorKind.InstallFailed };
}

/**
 * Returns true if the glob `userPattern` matches the package.json in `dir`. `absDir` is the
 * absolute path of `dir`, which is what an absolute pattern is matched against.
 */
function globLists(userPattern: Bytes, dir: Bytes, absDir: Bytes): boolean {
  const dir2 = isAbsolute(userPattern) ? absDir : dir;
  const iterator = pinned(bunPathsComponents(dir2));
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (ignoredWorkspacePaths(next)) {
      found = true;
      break;
    }
  }
  if (found) return false;
  const pattern = pinned(GenericPath.join([userPattern, letters("package.json")]).intoPortable());
  return matchPrepared(pattern.asSlice(), pinned(Shape.of(pattern.asSlice())), concat(dir2, letters("/package.json")).bytes(), Dots.Hide)
    .matches;
}

const IGNORED_PATHS: Lasting<Bytes[]> = IGNORED_PATHS_TABLE;

function ignoredWorkspacePaths(path: Bytes): boolean {
  return IGNORED_PATHS.some(other => isSame(other, path));
}
