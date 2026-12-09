"use on demand";
import { concat } from "../../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { type ArrayJSON, JsonValueKind } from "../../ast/e.ts";
import { DataKind } from "../../ast/expr.ts";
import { type Log, type Source, newStoreResetGuard, toSource } from "../../ast/index.ts";
import { storeRefGet2 } from "../../ast/nodes.ts";
import { quote } from "../../bun-core/fmt.ts";
import { Destination, errGeneric, printTintedTo } from "../../bun-core/output.ts";
import { fdInvalid } from "../../bun-core/util.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { GlobWalker, GlobWalkerIteratorDirEntryAccessorFalse, type WorkItem } from "../../glob/glob-walker.ts";
import { detectGlobSyntax } from "../../glob/index.ts";
import {
  Candidate,
  RootSelection,
  WorkspaceGraph,
  absPosixDir,
  errorUnmatched,
  firstRelational,
  negatedWorkspacesExcludes,
  negatedWorkspacesTake,
  quotePatterns,
  select,
  warnUnmatched,
  workspacesEntry,
} from "../../install/package-manager/workspace-selection.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { exit } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import type { ContextData } from "../../options-types/context.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import { parsedJsonParsePackageJson } from "../../parsers/json.ts";
import { dirname, dirnameOrRoot, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import type { DirEntryAccessor, DirEntryDirIter, DirEntryHandle } from "../../resolver/index.ts";
import { IncludeDependencies, IncludeScripts, PackageJSON } from "../../resolver/package-json.ts";
import type { Resolver } from "../../resolver/resolver.ts";
import { ThrownRuntimeErrorError, errorFromParsersErrorError, errorFromSysErrorError, viaError } from "../error.ts";
import { stringSlice } from "../../semver/index.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { asUtf8 } from "../../../rust/highway.ts";

const SKIP_LIST_TABLE: Lasting<Bytes[]> = [letters("."), letters("node_modules"), letters(".git")];

const SKIP_LIST: Lasting<Bytes[]> = SKIP_LIST_TABLE;

function globIgnoreFn(val: Bytes): boolean {
  "use inline";
  if (val.length === 0) return false;
  for (const skip of SKIP_LIST) if (isSame(val, skip)) return true;
  return false;
}

function getCandidatePackagePatterns(
  log: Log,
  outPatterns: Pinned<Vec<Bytes>>,
  negated: Pinned<Vec<Bytes>>,
  workdir_: Bytes,
  rootBuf: Bytes,
): Bytes {
  newStoreResetGuard();
  let workdir = workdir_;
  // Labeled loop with an inner labeled block; `continue` → `break 'body`,
  // `break` → `break 'walk`.
  for (;;) {
    block: {
      const jsonPath = pinned(GenericPath.resolve([workdir, letters("package.json")]));
      log.msgs.length = 0;
      log.errors = 0;
      log.warnings = 0;
      // Note: `bun.sys.File.toSource` was MOVE_DOWN'd to `toSource`
      // (T1 cannot name T2 — see src/sys/File.rs:446).
      const source = caught((): Pinned<Source> => toSource(jsonPath.asSlice(), false), ThrownSysErrorError);
      if (source instanceof ThrownSysErrorError) {
        const err = source.error;
        const errno = err.getErrno();
        if (
          errno === SystemErrno.ENOENT ||
          errno === SystemErrno.EACCES ||
          errno === SystemErrno.EPERM ||
          errno === SystemErrno.ENAMETOOLONG
        )
          break block;
        throw new ThrownRuntimeErrorError(errorFromSysErrorError(err));
      }
      // `defer allocator.free(jsonSource.contents)` — deleted; `jsonSource` owns its
      // contents and drops at end of scope.
      let e: ThrownParsersErrorError;
      const packageJson = parsedJsonParsePackageJson(source, log);
      if (packageJson instanceof ThrownParsersErrorError) {
        e = packageJson;
        throw new ThrownRuntimeErrorError(errorFromParsersErrorError(e.error));
      }
      const json = packageJson.root;
      const prop = json.asProperty(letters("workspaces"));
      if (prop === null) break block;
      const data = prop.expr.data;
      let jsonArray: Gc<Ref<ArrayJSON>>;
      if (data.kind === DataKind.EArrayJSON) {
        jsonArray = data.value;
      } else if (data.kind === DataKind.EObjectJSON) {
        const obj = data.value;
        const objLetters = obj.value.get(letters("packages"));
        if (objLetters !== null && objLetters.kind === JsonValueKind.Array) jsonArray = objLetters.value;
        else break;
      } else {
        break;
      }
      for (const item of storeRefGet2<ArrayJSON>(jsonArray).items()) {
        if (item.kind === JsonValueKind.String) {
          const patternStr = item.value;
          if (negatedWorkspacesTake(negated, patternStr)) continue;
          const entry = workspacesEntry(patternStr);
          const buffer = pinned(concat(cowDeref_U8s(entry), letters("/package.json")));
          outPatterns.push(buffer.bytes());
        } else {
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}: Failed to parse "workspaces" property: all items must be strings\n`,
          );
          exit(1);
        }
      }
      const parentTrimmed = withoutTrailingSep(workdir);
      rootBuf.set(parentTrimmed);
      return rootBuf.subarray(0, parentTrimmed.length);
    }
    const d = dirname(workdir);
    if (d === null) break;
    workdir = d;
  }
  // if we were not able to find a workspace root, we simply glob for all package.json files
  outPatterns.push(letters("**/package.json"));
  const rootDir = withoutTrailingSep(workdir_);
  rootBuf.set(rootDir);
  return rootBuf.subarray(0, rootDir.length);
}

class WorkspacePackage implements Value {
  constructor(
    readonly packageJsonPath: Bytes,
    readonly dir: Bytes,
    readonly json: Pinned<PackageJSON>,
  ) {}

  /** `package.json` name, or the directory relative to the workspace root for unnamed packages. */
  displayName(rootDir: Bytes): Bytes {
    if (this.json.name.length === 0) {
      const self = pinned(GenericPath.relative(rootDir, this.dir).intoPortable());
      return kept(self.asSlice());
    }
    return kept(this.json.name);
  }
}

class SelectedPackages implements Value {
  constructor(
    readonly rootDir: Bytes,
    readonly packages: Pinned<Vec<WorkspacePackage>>,
  ) {}

  /**
   * `error: Script "x" not found in package "a"` / `... in 3 packages matching "a*"` /
   * `... in 3 workspace packages`, then exit 1. `scripts` is already quoted.
   */
  errorScriptNotFound(ctx: ContextData, scripts: Bytes): never {
    const n = this.packages.length;
    if (n === 1) {
      errGeneric('Script {} not found in package "{}"', [asUtf8(scripts), asUtf8(this.packages.room[0].displayName(this.rootDir))]);
    } else if (ctx.workspaces) {
      errGeneric("Script {} not found in {} workspace packages", [asUtf8(scripts), `${n}`]);
    } else {
      const patterns = mappedList<Bytes, Bytes>(ctx.filters.all(), item => item);
      errGeneric("Script {} not found in {} packages matching {}", [
        asUtf8(scripts),
        `${n}`,
        asUtf8(quotePatterns(patterns.all()).bytes()),
      ]);
    }
    exit(1);
  }
}

/** Discovers the workspace packages under `cwd` and returns the ones `--filter` / `--workspaces` select, in discovery order. */
export function selectPackages(ctx: ContextData, resolver: Resolver, cwd: Bytes): SelectedPackages {
  let patterns: Pinned<Vec<Bytes>>;
  if (ctx.workspaces) {
    patterns = vecOf([letters("*")]);
  } else {
    const posixDirs = mappedList<Bytes, Bytes>(ctx.filters.all(), item => item);
    patterns = posixDirs;
  }
  const globPatterns = pinned(new Vec<Bytes>());
  const negated = pinned(new Vec<Bytes>());
  using rootBuf = pinned(pathBufferPoolGet());
  const rootDir = kept(getCandidatePackagePatterns(ctx.logMut(), globPatterns, negated, cwd, rootBuf.buf));
  const discovered = pinned(new Vec<WorkspacePackage>());
  forEachPackageJson(globPatterns.all(), negated, rootDir, packageJsonPath => {
    const dir = withoutTrailingSep(dirnameOrRoot(packageJsonPath));
    if (ctx.workspaces && isSame(dir, rootDir)) return;
    const json = PackageJSON.parse(resolver, dir, fdInvalid(), null, IncludeScripts.IncludeScripts, IncludeDependencies.Main);
    if (json === null) {
      const p = quote(packageJsonPath);
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}warn${c.r}${c.d}:${c.r} Failed to read ${displayed(p)}, skipping this workspace package\n`,
      );
      flush();
      return;
    }
    discovered.push(new WorkspacePackage(packageJsonPath, kept(dir), json));
  });
  const posixDirs = mappedList<WorkspacePackage, Bytes>(discovered.all(), item => absPosixDir(item.dir, letters(".")));
  const workspacePackages = discovered.all();
  const bytess = posixDirs.all();
  const count = Math.min(workspacePackages.length, bytess.length);
  const candidates = pinned(new Vec<Candidate>());
  candidates.reserve(count);
  for (let i = 0; i < count; i++) candidates.push(new Candidate(workspacePackages[i].json.name, bytess[i], false));
  const relational = firstRelational(patterns.all());
  let graph: WorkspaceGraph | null;
  if (relational !== null) {
    const names = mappedList<WorkspacePackage, Bytes>(discovered.all(), item => item.json.name);
    graph = WorkspaceGraph.fromDependencyNames(names.all(), i => {
      const deps = discovered.room[i].json.dependencies;
      const buf = cowDeref_U8s(deps.sourceBuf);
      const keys = deps.map.getKeys();
      const vec = pinned(new Vec<Bytes>());
      vec.reserve(keys.length);
      for (const key of keys) vec.push(stringSlice(key, buf));
      return vec.all();
    });
  } else {
    graph = null;
  }
  const selection = select(patterns.all(), cwd, candidates.all(), graph, RootSelection.Implicit);
  const discoveredWorkspacePackages = discovered.all();
  const packages = pinned(new Vec<WorkspacePackage>());
  for (let item = 0; item < discoveredWorkspacePackages.length; item++) {
    const discoveredWorkspacePackage = discoveredWorkspacePackages[item];
    if (!selection.selected.isSet(item)) continue;
    packages.push(discoveredWorkspacePackage);
  }
  if (packages.length === 0) {
    if (ctx.ifPresent) exit(0);
    if (ctx.workspaces) {
      errGeneric("No workspace packages found");
      exit(1);
    }
    errorUnmatched(patterns.all());
  }
  warnUnmatched(patterns.all(), selection.unmatchedPatterns.all());
  return new SelectedPackages(rootDir, packages);
}

function forEachPackageJson(patterns: Lasting<Bytes[]>, negated: Pinned<Vec<Bytes>>, rootDir: Bytes, found: (a: Bytes) => void): void {
  for (const pattern of patterns) {
    let walker: Pinned<GlobWalker<DirEntryAccessor, Records<WorkItem<DirEntryAccessor, DirEntryHandle>>>>;
    try {
      const via$runtimeErrorErrorFromErrorError$ThrownErrorError2:
        Pinned<GlobWalker<DirEntryAccessor, Records<WorkItem<DirEntryAccessor, DirEntryHandle>>>> | ThrownSysErrorError = viaError(() =>
        GlobWalker.initWithCwd(pattern, rootDir, true, true, false, true, true, globIgnoreFn),
      );
      if (via$runtimeErrorErrorFromErrorError$ThrownErrorError2 instanceof ThrownSysErrorError)
        throw via$runtimeErrorErrorFromErrorError$ThrownErrorError2;
      walker = via$runtimeErrorErrorFromErrorError$ThrownErrorError2;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownRuntimeErrorError(errorFromSysErrorError(e.error));
    }
    const iter = pinned(
      GlobWalkerIteratorDirEntryAccessorFalse.new<
        DirEntryAccessor,
        Records<WorkItem<DirEntryAccessor, DirEntryHandle>>,
        DirEntryHandle,
        DirEntryDirIter
      >(walker),
    );
    try {
      const via$runtimeErrorErrorFromErrorError$ThrownErrorError2: true | ThrownSysErrorError = viaError(() => iter.init());
      if (via$runtimeErrorErrorFromErrorError$ThrownErrorError2 instanceof ThrownSysErrorError)
        throw via$runtimeErrorErrorFromErrorError$ThrownErrorError2;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownRuntimeErrorError(errorFromSysErrorError(e.error));
    }
    for (;;) {
      const via$runtimeErrorErrorFromErrorError$ThrownErrorError2: Bytes | null | ThrownSysErrorError = viaError(() => iter.next());
      if (
        !(via$runtimeErrorErrorFromErrorError$ThrownErrorError2 instanceof ThrownSysErrorError) &&
        via$runtimeErrorErrorFromErrorError$ThrownErrorError2 !== null
      ) {
        const path = via$runtimeErrorErrorFromErrorError$ThrownErrorError2;
        if (detectGlobSyntax(pattern)) {
          const self = pinned(GenericPath.relative(rootDir, dirnameOrRoot(path)));
          if (negatedWorkspacesExcludes(negated, self.asSlice())) continue;
        }
      }
      if (
        !(via$runtimeErrorErrorFromErrorError$ThrownErrorError2 instanceof ThrownSysErrorError) &&
        via$runtimeErrorErrorFromErrorError$ThrownErrorError2 !== null
      ) {
        const path = via$runtimeErrorErrorFromErrorError$ThrownErrorError2;
        // As in `bun install`, a `!` entry never removes a path that's listed literally.
        found(path);
      } else {
        if (
          !(via$runtimeErrorErrorFromErrorError$ThrownErrorError2 instanceof ThrownSysErrorError) &&
          via$runtimeErrorErrorFromErrorError$ThrownErrorError2 === null
        )
          break;
        if (!(via$runtimeErrorErrorFromErrorError$ThrownErrorError2 instanceof ThrownSysErrorError)) unreachable();
        const err = via$runtimeErrorErrorFromErrorError$ThrownErrorError2.error;
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: could not search for workspace packages: ${displayed(err)}\n`);
      }
    }
  }
}
