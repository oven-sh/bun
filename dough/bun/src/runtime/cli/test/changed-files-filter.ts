"use on demand";
import { Buf, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, kept } from "../../../../rust/bytes.ts";
import { Ref, caught, failureOf } from "../../../../rust/core.ts";
import { displayed, formatted } from "../../../../rust/formatting.ts";
import { type Aim, aim } from "../../../../rust/pointers.ts";
import { Vec, filled, madeTimes, mappedList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { indexInit, indexIsRuntime, indexIsValid } from "../../../ast/base.ts";
import { Log } from "../../../ast/index.ts";
import { Target } from "../../../ast/target.ts";
import { trim } from "../../../bun-alloc/index.ts";
import { PATH } from "../../../bun-core/env-var.ts";
import { quote } from "../../../bun-core/fmt.ts";
import { handleOom } from "../../../bun-core/global.ts";
import { Destination, errGeneric, printTintedTo } from "../../../bun-core/output.ts";
import { isNonEmptyField, splitAny } from "../../../bun-core/string/immutable.ts";
import { fdCwd, zBoxAsPtr, zBoxAsZstr, zBoxFromBytes, zStrAsPtr, zStrFromSliceWithNul, zStrToZbox } from "../../../bun-core/util.ts";
import { BundleV2 } from "../../../bundler/bundle-v2.ts";
import { multiArrayListItemsImportRecords } from "../../../bundler/bundled-ast.ts";
import { ThrownBundlerErrorError, errorName as bundlerErrorErrorName } from "../../../bundler/error.ts";
import { multiArrayListItemsSource } from "../../../bundler/graph.ts";
import { PackagesOption } from "../../../bundler/options.ts";
import { Transpiler } from "../../../bundler/transpiler.ts";
import { StringHashMap, StringSet } from "../../../collections/array-hash-map.ts";
import { DynamicBitSet } from "../../../collections/bit-set.ts";
import type { GetOrPutResult } from "../../../collections/index.ts";
import { atomicU32Default } from "../../../common/answers.ts";
import { OfBytes3 } from "../../../common/manuals.ts";
import { dropBundleV2 } from "../../../common/members.ts";
import type { VirtualMachine } from "../../../jsc/virtual-machine.ts";
import { alloc } from "../../../model/alloc/mimalloc-arena.ts";
import { randBytes } from "../../../model/boringssl-sys.ts";
import { exit } from "../../../model/core.ts";
import { hexBytesFmt } from "../../../model/core/fmt.ts";
import { flush } from "../../../model/core/output.ts";
import { getenvZ } from "../../../model/core/util.ts";
import { type AnyEventLoop, anyEventLoopInit } from "../../../model/event-loop/any-event-loop.ts";
import { setenv } from "../../../model/libc/unix.ts";
import { type ContextData, HotReload } from "../../../options-types/context.ts";
import { GenericPath } from "../../../paths/path.ts";
import { FileSystem, RealFS } from "../../../resolver/index.ts";
import { Packages } from "../../../resolver/options.ts";
import { ThrownSpawnErrorError, errorName as spawnErrorErrorName } from "../../../spawn/error.ts";
import { Options, type Result as ProcessResult, SyncStdioKind, spawn } from "../../../spawn/process.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { File } from "../../../sys/file.ts";
import { exists, existsZ, unlink } from "../../../sys/index.ts";
import { which } from "../../../which/index.ts";
import { asUtf8 } from "../../../../rust/highway.ts";

const GET_CHANGED_FILES_TABLE: Lasting<Bytes[]> = [letters("rev-parse"), letters("--show-toplevel")];

const GET_CHANGED_FILES_DIFF_ETC: Lasting<Bytes[]> = [letters("diff"), letters("--name-only"), letters("HEAD"), letters("--")];

const GET_CHANGED_FILES_DIFF_ETC_2: Lasting<Bytes[]> = [letters("diff"), letters("--name-only"), letters("--")];

const GET_CHANGED_FILES_DIFF_ETC_3: Lasting<Bytes[]> = [letters("diff"), letters("--name-only"), letters("--cached"), letters("--")];

const GET_CHANGED_FILES_LS_FILES_ETC: Lasting<Bytes[]> = [
  letters("ls-files"),
  letters("--others"),
  letters("--exclude-standard"),
  letters("--full-name"),
];

export class Result implements Value {
  constructor(
    /**
     * The filtered list of test files. Slice of the original `testFiles`
     * allocation, owned by the caller.
     */
    readonly testFiles: Lasting<Bytes[]>,
    /** Number of files git reported as changed. */
    readonly changedCount: usize,
    /** Number of test files before filtering. */
    readonly totalTests: usize,
    /**
     * Absolute paths of every local source file that participates in the
     * module graph (test entry points and everything they transitively
     * import, excluding node_modules). Used by `--changed --watch` to watch
     * files that would not otherwise be loaded when a subset of tests runs.
     * Owned by the caller; each element is individually allocated.
     */
    readonly moduleGraphFiles: Pinned<Vec<Bytes>>,
  ) {}
}

/**
 * Filter `testFiles` in place to only the entries whose module graph
 * reaches a changed file. On success, `testFiles` is compacted (preserving
 * order) and the new length is returned via `Result.testFiles`.
 */
export function filter(ctx: ContextData, vm: VirtualMachine, testFiles: Lasting<Bytes[]>, changedSince: Bytes): Result {
  const topLevelDir = FileSystem.get().topLevelDir();
  // If this process was restarted by the --watch file watcher, it
  // recorded exactly which files changed in this env var before
  // exec()ing. Use that as the changed-file set instead of re-querying
  // git, so editing one file re-runs only the tests that reach that
  // file rather than every test affected by any uncommitted change.
  // (On Windows the watcher restarts via TerminateProcess + parent
  // respawn, which cannot carry state, so this is POSIX-only; Windows
  // falls through to git below.)
  const triggerSet = consumeWatchTrigger();
  let changedFiles: Pinned<StringSet>;
  if (triggerSet !== null) {
    changedFiles = triggerSet;
  } else {
    const set = caught(() => getChangedFiles(topLevelDir, changedSince), ThrownGitError);
    if (!(set instanceof ThrownGitError)) {
      changedFiles = set;
    } else {
      if (set instanceof ThrownGitError && set.error === GitError.GitNotFound) {
        errGeneric("<b>--changed<r> requires <b>git<r> to be installed and in PATH");
        // get_changed_files already printed the git error output.
        exit(1);
      }
      exit(1);
    }
  }
  if (testFiles.length === 0)
    return new Result(subarray(testFiles, 0, 0), changedFiles.count(), /* totalTests */ 0, /* moduleGraphFiles */ new Vec<Bytes>());
  // With a clean working tree and no --watch, nothing can be affected and
  // there is no watcher to seed, so skip the module-graph scan entirely.
  if (changedFiles.count() === 0 && ctx.debug.hotReload !== HotReload.Watch) {
    const total = testFiles.length;
    return new Result(subarray(testFiles, 0, 0), /* changedCount */ 0, total, /* moduleGraphFiles */ new Vec<Bytes>());
  }
  // Convert the interned-path list to []const []const u8 for the bundler.
  const entryPoints = mappedList<Bytes, Bytes>(testFiles, item => item);
  // Build a dedicated transpiler for scanning. We do not reuse the VM's
  // transpiler because BundleV2.init takes ownership of the allocator and
  // log, and we want the runtime transpiler left untouched for actually
  // executing tests afterward.
  const log = alloc(Log.new());
  const t = caught(() => Transpiler.init(log, ctx.args.clone(), vm.transpiler.env), ThrownBundlerErrorError);
  if (t instanceof ThrownBundlerErrorError) {
    const err = t.error;
    errGeneric("Failed to initialize module graph scanner for --changed: {s}", [bundlerErrorErrorName(err)]);
    exit(1);
  }
  t.options.target = Target.Bun;
  // Do not follow bare specifiers into node_modules; changes there are not
  // considered local edits.
  t.options.packages = PackagesOption.External;
  // The module graph scan is best-effort. A test file that imports
  // something unresolved should still be considered, not abort --changed.
  t.options.ignoreModuleResolutionErrors = true;
  t.options.outputDir = NOTHING;
  t.options.treeShaking = false;
  t.configureLinker();
  failureOf(() => t.configureDefines(), ThrownBundlerErrorError);
  // `Transpiler.init` already projected resolver.opts, so sync only the
  // fields we changed above.
  t.resolver.opts.target = t.options.target;
  t.resolver.opts.packages = Packages.External;
  t.resolver.opts.outputDir = NOTHING;
  t.resolver.envLoader = t.env;
  // Stack-owned Mini loop so its tasks/concurrent_tasks queues drop at
  // scope exit; the arena bulk-free skips Drop.
  const eventLoop: Gc<Ref<AnyEventLoop>> = new Ref<AnyEventLoop>(anyEventLoopInit());
  const bundle = caught(() => BundleV2.scanModuleGraphFromCli(t, eventLoop, entryPoints.all()), ThrownBundlerErrorError);
  if (bundle instanceof ThrownBundlerErrorError) {
    const err = bundle.error;
    const p = bundlerErrorErrorName(err);
    printTintedTo(
      Destination.Stderr,
      c => `${c.yellow}warn${c.r}${c.d}:${c.r} --changed: failed to build module graph (${p}); running all tests\n`,
    );
    // Fall back to running every test rather than aborting the run.
    flush();
    flush();
    const total = testFiles.length;
    return new Result(testFiles, changedFiles.count(), total, /* moduleGraphFiles */ new Vec<Bytes>());
  }
  let bundleLives = true;
  try {
    const sources = multiArrayListItemsSource(bundle.graph.inputFiles);
    const importRecords = multiArrayListItemsImportRecords(bundle.graph.ast);
    // Map absolute source path -> source index for paths that participate in
    // the graph. This lets us look up changed-file paths quickly.
    const pathToIndex = pinned(StringHashMap.new<u32, typeof OfBytes3>(OfBytes3));
    const each = pinned(new Vec<u32>());
    const importers = pinned(vecOf(madeTimes(sources.length, (): Pinned<Vec<u32>> => each.clone())));
    // Reverse graph: for each source index, the list of source indexes that
    // import it. Built once, then used for a backward BFS from every changed
    // file.
    // Reserve once so the dupe+append below cannot leak a duped path if the
    // list ever needed to grow and failed.
    const graphFiles = pinned(roomy<Bytes>(sources.length));
    for (let idx = 0; idx < sources.length; idx++) {
      const source = sources[idx];
      const index = indexInit<u32>(idx);
      if (indexIsRuntime(index)) continue;
      const pathText = source.path.text;
      if (pathText.length === 0) continue;
      // Only record real on-disk files (the bundler reserves a few
      // virtual slots whose namespace is not "file").
      if (!source.path.isFile()) continue;
      // All scanned entry points are absolute, and the resolver emits
      // absolute file paths as well.
      const first = handleOom<GetOrPutResult<u32, Aim<u32>>>(pathToIndex.getOrPutVec<u32, 0>(pathText, atomicU32Default));
      // One file under two `with { type }` loaders is two modules. An entry point is enqueued first.
      if (first.foundExisting) continue;
      aim<u32>(first.valuePtr, idx);
      // Copy out of the bundler's arena so the caller can use these paths
      // after the BundleV2 heap is gone.
      graphFiles.push(kept(pathText));
    }
    for (let idx = 0; idx < importRecords.length; idx++) {
      const records = importRecords[idx];
      for (const record of records.all()) {
        const dep = record.sourceIndex;
        if (!indexIsValid(dep) || indexIsRuntime(dep)) continue;
        if (dep >= sources.length) continue;
        importers.room[dep].push(idx);
      }
    }
    const slotToSource = pinned(vecOf<u32 | null>(filled<u32 | null>(testFiles.length, null)));
    // Map the original test_files slot -> bundler source index. An entry
    // point that failed to resolve is skipped by enqueueEntryPoints, so
    // match by absolute path via path_to_index rather than by position.
    const all = slotToSource.all();
    const count = Math.min(testFiles.length, all.length);
    for (let i = 0; i < count; i++) {
      const tf = testFiles[i];
      const x = pathToIndex.inner.get(tf);
      all[i] = x;
    }
    // BFS backward from every changed file that participates in the graph.
    const affected = handleOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(sources.length));
    const queue = pinned(new Vec<u32>());
    for (let idx = 0; idx < sources.length; idx++) {
      const source = sources[idx];
      if (source.path.isFile() && changedFiles.contains(source.path.text)) {
        affected.set(idx);
        queue.push(idx);
      }
    }
    while (queue.length > 0) {
      const idx = queue.pop();
      for (const importer of importers.room[idx].all()) {
        if (affected.isSet(importer)) continue;
        affected.set(importer);
        queue.push(importer);
      }
    }
    // A test file is selected if (a) its entry point source index is marked
    // affected, or (b) the test file itself is in the changed set (covers
    // test files that failed to enter the graph for any reason).
    let write: usize = 0;
    const total = testFiles.length;
    for (let i = 0; i < total; i++) {
      const tf = testFiles[i];
      const maybeSource = slotToSource.room[i];
      const keep = changedFiles.contains(tf) || (maybeSource !== null && affected.isSet(maybeSource));
      if (keep) {
        testFiles[write] = tf;
        write++;
      }
    }
    // `toAst()` materializes `Vec<Symbol>` / `Vec<Part>` / `Vec<ImportRecord>` on the
    // global heap and the slab-only `MultiArrayList` drop never frees them, so
    // release the graph columns and the bundler-owned worker pool now that
    // everything needed has been copied out above.
    bundleLives = false;
    dropBundleV2(bundle);
    return new Result(subarray(testFiles, 0, write), changedFiles.count(), total, graphFiles);
  } finally {
    if (bundleLives) dropBundleV2(bundle);
  }
}

const TRIGGER_FILE_ENV_VAR_Z: Bytes = zStrFromSliceWithNul(letters("BUN_INTERNAL_TEST_CHANGED_TRIGGER_FILE\u0000"));

/**
 * Make sure the trigger-file env var is set (generating a fresh temp
 * path if this is the first process in the --watch chain) and return the path.
 */
export function initWatchTrigger(): Bytes | null {
  // Windows --watch restarts via TerminateProcess + parent
  // respawn with the parent's (unchanged) env, so a setenv in
  // the first child would not reach subsequent children. Fall
  // back to re-querying git on each restart there for now.
  const existing = getenvZ(TRIGGER_FILE_ENV_VAR_Z);
  if (existing !== null) return zBoxFromBytes(existing);
  const rand = zeros(16);
  randBytes(rand);
  const tmpdir = RealFS.tmpdirPath();
  const fresh = pinned(GenericPath.fromU8(tmpdir));
  fresh.pushFmt(`.bun-test-changed-${formatted(f => hexBytesFmt(rand, f, true))}.trigger`);
  const fresh2 = zStrToZbox(fresh.asSlice());
  // Export once so every exec()'d descendant inherits the same
  // path. Adding (not removing) an env var is safe w.r.t.
  // the environ snapshot; it simply won't be visible to code that
  // iterates the startup-captured slice in this process.
  setenv(zStrAsPtr(TRIGGER_FILE_ENV_VAR_Z), zBoxAsPtr(fresh2), 1);
  return fresh2;
}

/**
 * If the previous process's watcher recorded which files triggered
 * this restart, read the newline-separated absolute-path list out of
 * the trigger file, delete the file, and return the set. Returns null
 * if the file is absent, empty, or every path no longer exists (in
 * which case the caller falls back to querying git).
 */
function consumeWatchTrigger(): Pinned<StringSet> | null {
  const triggerPathRaw = getenvZ(TRIGGER_FILE_ENV_VAR_Z);
  if (triggerPathRaw === null) return null;
  if (triggerPathRaw.length === 0) return null;
  const triggerPath = zBoxFromBytes(triggerPathRaw);
  const contents = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), zBoxAsZstr(triggerPath)), ThrownSysErrorError);
  if (contents instanceof ThrownSysErrorError) return null;
  // Consume-once: the next restart writes a fresh list. If the
  // process restarts for any other reason (crash + auto-reload) it
  // should fall back to git, not re-read a stale list.
  failureOf(() => unlink(zBoxAsZstr(triggerPath)), ThrownSysErrorError);
  const set = pinned(StringSet.new());
  const iterator = splitAny(contents.bytes(), letters("\r\n"));
  for (let path = iterator.next(); path !== null; path = iterator.next()) {
    if (!isNonEmptyField(path)) continue;
    // The watcher may see a file disappear (delete/rename). A path
    // that no longer exists cannot appear in the module graph this
    // run, so drop it; its importers will still be picked up if the
    // importer file itself was touched.
    if (!exists(path)) continue;
    // OOM-only Result
    set.insert(path);
  }
  // If every triggering path was a deletion, fall back to git so the
  // user at least gets the same behaviour as the initial run rather
  // than "0 changed files, nothing to run".
  if (set.count() === 0) return null;
  return set;
}

const enum GitError {
  GitNotFound,
  GitFailed,
}

/**
 * Return the set of changed files (absolute paths) according to git.
 *
 * With `since == ""` this is the union of unstaged, staged, and
 * untracked files. With a ref, it is `git diff --name-only <since>`
 * unioned with untracked files (a brand-new file is "changed since"
 * any prior commit). Paths that do not exist on disk (deletions) are
 * skipped since they cannot appear in the module graph.
 */
function getChangedFiles(topLevelDir: Bytes, since: Bytes): Pinned<StringSet> {
  const gitPath = which(PATH.get() ?? NOTHING, topLevelDir, letters("git"));
  if (gitPath === null) throw new ThrownGitError(GitError.GitNotFound);
  // Find the git repository root so we can make the paths git prints
  // absolute (git prints paths relative to the repo toplevel with these
  // commands).
  const stderr = runGit(gitPath.asSlice(), topLevelDir, GET_CHANGED_FILES_TABLE);
  let gitRoot: Bytes;
  switch (stderr.kind) {
    case GitResultKind.SpawnFailed:
      throw new ThrownGitError(GitError.GitFailed);
    case GitResultKind.ExitError: {
      const stderr2 = stderr.stderr;
      if (stderr2.length !== 0) errGeneric("--changed: {s}", [asUtf8(trim(stderr2.bytes(), letters(" \r\n\t")))]);
      else errGeneric("--changed requires running inside a git repository");
      throw new ThrownGitError(GitError.GitFailed);
    }
    case GitResultKind.Ok:
      gitRoot = kept(trim(stderr.stdout.bytes(), letters(" \r\n\t")));
      break;
  }
  const set = pinned(StringSet.new());
  if (since.length === 0) {
    // Uncommitted (unstaged + staged). `git diff HEAD` covers both.
    // On a repo with no commits, `HEAD` is unresolved; fall back to just
    // `git diff` (unstaged) + staged.
    const stdout = runGit(gitPath.asSlice(), topLevelDir, GET_CHANGED_FILES_DIFF_ETC);
    switch (stdout.kind) {
      case GitResultKind.SpawnFailed:
        throw new ThrownGitError(GitError.GitFailed);
      case GitResultKind.Ok: {
        const stdout2 = stdout.stdout;
        appendPaths(set, gitRoot, stdout2.bytes());
        break;
      }
      case GitResultKind.ExitError: {
        const stdout = runGit(gitPath.asSlice(), topLevelDir, GET_CHANGED_FILES_DIFF_ETC_2);
        switch (stdout.kind) {
          case GitResultKind.SpawnFailed:
            throw new ThrownGitError(GitError.GitFailed);
          case GitResultKind.Ok: {
            const stdout2 = stdout.stdout;
            appendPaths(set, gitRoot, stdout2.bytes());
            break;
          }
          case GitResultKind.ExitError:
            break;
        }
        const stdout2 = runGit(gitPath.asSlice(), topLevelDir, GET_CHANGED_FILES_DIFF_ETC_3);
        switch (stdout2.kind) {
          case GitResultKind.SpawnFailed:
            throw new ThrownGitError(GitError.GitFailed);
          case GitResultKind.Ok: {
            const stdout = stdout2.stdout;
            appendPaths(set, gitRoot, stdout.bytes());
            break;
          }
          case GitResultKind.ExitError:
            break;
        }
        break;
      }
    }
  } else {
    const stderr = runGit(gitPath.asSlice(), topLevelDir, [letters("diff"), letters("--name-only"), since, letters("--")]);
    switch (stderr.kind) {
      case GitResultKind.SpawnFailed:
        throw new ThrownGitError(GitError.GitFailed);
      case GitResultKind.ExitError: {
        const stderr2 = stderr.stderr;
        if (stderr2.length !== 0) errGeneric("--changed: {s}", [asUtf8(trim(stderr2.bytes(), letters(" \r\n\t")))]);
        else errGeneric("--changed: git diff against {f} failed", [displayed(quote(since))]);
        throw new ThrownGitError(GitError.GitFailed);
      }
      case GitResultKind.Ok: {
        const stdout = stderr.stdout;
        appendPaths(set, gitRoot, stdout.bytes());
        break;
      }
    }
  }
  // Untracked files are always considered changed — a brand-new file
  // did not exist at HEAD or at `since`, so it is "changed since"
  // either. `git diff --name-only` never reports untracked files, so
  // supplement with ls-files in both branches above. `--full-name`
  // forces repo-root-relative output regardless of our cwd, matching
  // `git diff --name-only`.
  const stdout = runGit(gitPath.asSlice(), topLevelDir, GET_CHANGED_FILES_LS_FILES_ETC);
  switch (stdout.kind) {
    case GitResultKind.SpawnFailed:
      throw new ThrownGitError(GitError.GitFailed);
    case GitResultKind.Ok: {
      const stdout2 = stdout.stdout;
      appendPaths(set, gitRoot, stdout2.bytes());
      break;
    }
    case GitResultKind.ExitError:
      break;
  }
  return set;
}

const enum GitResultKind {
  /** `runGit` has already reported the spawn error. */
  SpawnFailed,
  ExitError,
  Ok,
}
type GitResult =
  | { readonly kind: GitResultKind.SpawnFailed }
  | { readonly kind: GitResultKind.ExitError; readonly stderr: Pinned<Buf> }
  | { readonly kind: GitResultKind.Ok; readonly stdout: Pinned<Buf> };

function runGit(gitPath: Bytes, cwd: Bytes, args: Lasting<Bytes[]>): GitResult {
  const argv = pinned(roomy<Bytes>(args.length + 3));
  argv.push(gitPath);
  // `core.quotePath` (on by default) wraps non-ASCII filenames in quotes
  // and emits octal escapes. We want raw UTF-8 paths so they match the
  // bundler's resolved paths byte-for-byte.
  argv.push(letters("-c"));
  argv.push(letters("core.quotePath=off"));
  argv.add(args);
  let result: Pinned<ProcessResult> | ThrownSysErrorError | ThrownSpawnErrorError;
  try {
    const list = mappedList<Bytes, Bytes>(argv.all(), item => kept(item));
    result = spawn(
      new Options(
        /* stdin */ { kind: SyncStdioKind.Ignore },
        /* stdout */ { kind: SyncStdioKind.Buffer },
        /* stderr */ { kind: SyncStdioKind.Buffer },
        /* ipc */ null,
        kept(cwd),
        /* detached */ false,
        /* argv */ list.moved(),
        /* envp */ null,
        /* argv0 */ null,
      ),
    );
  } catch (e) {
    if (!(e instanceof ThrownSpawnErrorError)) throw e;
    result = e;
  }
  if (result instanceof ThrownSpawnErrorError) {
    const err = result.error;
    errGeneric("--changed: failed to spawn git: {s}", [spawnErrorErrorName(err)]);
    return { kind: GitResultKind.SpawnFailed };
  }
  const proc = result;
  if (proc instanceof ThrownSysErrorError) {
    const err = proc.error;
    errGeneric("--changed: failed to spawn git: {f}", [displayed(err)]);
    return { kind: GitResultKind.SpawnFailed };
  }
  if (proc.isOk()) return { kind: GitResultKind.Ok, stdout: proc.stdout };
  return { kind: GitResultKind.ExitError, stderr: proc.stderr };
}

/**
 * Parse newline-delimited repo-relative paths from git output, join each
 * with the repository root, and insert existing files into `set`.
 */
function appendPaths(set: Pinned<StringSet>, gitRoot: Bytes, stdout: Bytes): void {
  const iterator = splitAny(stdout, letters("\r\n"));
  for (let line = iterator.next(); line !== null; line = iterator.next()) {
    if (!isNonEmptyField(line)) continue;
    const rel = trim(line, letters(" \t"));
    if (rel.length === 0) continue;
    const abs = pinned(GenericPath.resolve([gitRoot, rel]));
    // Skip deletions; the bundler can only parse files that exist.
    if (!existsZ(abs.asSlice())) continue;
    // OOM-only Result
    set.insert(abs.asSlice());
  }
}

class ThrownGitError {
  constructor(readonly error: GitError) {}
}
