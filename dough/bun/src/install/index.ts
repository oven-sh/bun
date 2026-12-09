"use on demand";
"use among threads";
import { Buf, concat, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, cut, isSame, startsWith } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../rust/core.ts";
import { nextMultipleOf, usizeOf } from "../../rust/integers.ts";
import { defined } from "../../rust/pointers.ts";
import { beginOnce, endOnce, makeOnce } from "../../rust/threads.ts";
import { only, pinned } from "../../rust/vec.ts";
import { addressOfElement, catchUp, ch, isArm64, letters, u64 } from "dough";
import { ThrownInstallErrorError, errorFromErrorError, stripBinDirs } from "../ahead.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { u64HexVarLower } from "../bun-core/fmt.ts";
import { eqlComptime } from "../bun-core/string/immutable.ts";
import { FileKind, argv, argvGet, kindFromMode, zBoxAsZstr, zBoxFromBytes2, zBoxFromVec, zStrFromSliceWithNul } from "../bun-core/util.ts";
import { SHELLS_TO_SEARCH_TABLE } from "../common/tables.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { INVALID_DEPENDENCY_ID, INVALID_PACKAGE_ID } from "../install-types/resolver-hooks.ts";
import type { Integrity } from "./integrity.ts";
import type { StreamType } from "./lockfile/bun.lockb.ts";
import { __AssertStr } from "../model/const-format/pmr.ts";
import { asBytesWithNul, selfExePath } from "../model/core/util.ts";
import { isEnabled } from "../model/io/parent-death-watchdog.ts";
import { getuid } from "../model/sys/c.ts";
import { isExecutableFilePath } from "../model/sys/posix-impl.ts";
import { DELIMITER, basename as pathsBasename } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { lstat, mkdir, readlink, symlink, unlink } from "../sys/index.ts";
import { which } from "../which/index.ts";

const HARDCODED_POPULAR_ONES_BIN_BASH_U0000_ETC: Lasting<Bytes[]> = [
  zStrFromSliceWithNul(letters("/bin/bash\u0000")),
  zStrFromSliceWithNul(letters("/usr/bin/bash\u0000")),
  zStrFromSliceWithNul(letters("/usr/local/bin/bash\u0000")),
  zStrFromSliceWithNul(letters("/bin/sh\u0000")),
  zStrFromSliceWithNul(letters("/usr/bin/sh\u0000")),
  zStrFromSliceWithNul(letters("/usr/bin/zsh\u0000")),
  zStrFromSliceWithNul(letters("/usr/local/bin/zsh\u0000")),
  zStrFromSliceWithNul(letters("/system/bin/sh\u0000")),
];

const CONCAT_STR: string = isArm64() ? "bun/1.4.6 npm/? node/v26.12.1 linux arm64" : "bun/1.4.6 npm/? node/v26.12.1 linux x64";

export const enum Shell {
  Unknown,
  Bash,
  Zsh,
  Fish,
  Pwsh,
}

export function shellFromEnv(shell: Bytes): Shell {
  const basename = pathsBasename(shell);
  if (eqlComptime(basename, letters("bash"))) return Shell.Bash;
  if (eqlComptime(basename, letters("zsh"))) return Shell.Zsh;
  if (eqlComptime(basename, letters("fish"))) return Shell.Fish;
  if (eqlComptime(basename, letters("pwsh")) || eqlComptime(basename, letters("powershell"))) return Shell.Pwsh;
  return Shell.Unknown;
}

/**
 * Canonical `PRETEND_TO_BE_NODE` flag.
 * Set once during single-threaded startup by `Command.which()`
 * in `cli` when argv[0] basename == "node"; read by both the
 * runtime CLI and the install-tier `RunCommand` helpers below. Lives in
 * `bunInstall` (not `bun_runtime`) so both crates can address the SAME
 * static without a dep-cycle — `cli` re-exports it.
 */
export const PRETEND_TO_BE_NODE: Lasting<boolean[]> = only<boolean>(false);

const RUN_COMMAND_SHELLS_TO_SEARCH: Lasting<Bytes[]> = SHELLS_TO_SEARCH_TABLE;

/**
 * `/tmp/bun-node-<uid>-<sha>` (or debug variant): `/tmp` is everybody's, this is one user's.
 *
 * NOTE: the SHA alone does not uniquely identify a binary — two local
 * builds at the same commit share this dir. `create_fake_temporary_node_executable`
 * therefore re-points a stale link on EEXIST instead of trusting it.
 */
export function runCommandBunNodeDir(): Bytes {
  makeOnce(DIR, 0, () => zBoxFromBytes2(`${TMP}/bun-node-${getuid()}${SUFFIX}`));
  catchUp();
  return zBoxAsZstr(DIR[0]!);
}

const TMP: string = "/tmp";
const SUFFIX: string = "-626d01310";
const DIR: Lasting<(Bytes | null)[]> = only<Bytes | null>(null);

function runCommandFindShellImpl(path: Bytes, cwd: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  for (const shell of RUN_COMMAND_SHELLS_TO_SEARCH) {
    const found = which(path, cwd, shell);
    if (found !== null) return found;
  }
  let found: Bytes | null = null;
  for (const item of HARDCODED_POPULAR_ONES) {
    if (isExecutableFilePath(item)) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  return GenericPath.fromU8(found);
}

const HARDCODED_POPULAR_ONES: Lasting<Bytes[]> = HARDCODED_POPULAR_ONES_BIN_BASH_U0000_ETC;

/**
 * Find the "best" shell to use. Cached to only run once.
 * Returns a slice into a process-lifetime static buffer (includes trailing NUL).
 */
export function runCommandFindShell(path: Bytes, cwd: Bytes): Bytes | null {
  // PORTING.md §Concurrency: `bun.once` + static buf → OnceLock. Store the
  // result bytes (including NUL) directly in the OnceLock so the borrow is
  // trivially `'static` — avoids the Mutex+data_ptr dance from the draft.
  if (ONCE[0] === undefined) {
    const turn = beginOnce(addressOfElement(ONCE, 0));
    try {
      if (ONCE[0] === undefined) {
        ONCE[0] = undefined as Pinned<Buf> | null | undefined;
        const f = (): Pinned<Buf> | null => {
          const path2 = pinned(stripBinDirs(path));
          const found = runCommandFindShellImpl(path2.bytes(), cwd);
          if (found === null) return null;
          // Includes trailing NUL so the caller may treat it as `[:0]const u8`.
          return Buf.of(asBytesWithNul(found.asSlice()));
        };
        ONCE[0] = f();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  const buf = defined(ONCE[0]);
  return buf !== null ? buf.bytes() : null;
}

const ONCE: Lasting<(Pinned<Buf> | null | undefined)[]> = only<Pinned<Buf> | null | undefined>(undefined);

/**
 * Symlinks/hardlinks the running bun binary as
 * `node` + `bun` inside a temp dir and prepends that dir to `path`.
 *
 * `#[cold]`: only reached on the `bun run <script>` / lifecycle-script
 * slow path, never on plain `bun foo.js` startup. Forcing it into
 * `.text.unlikely.*` keeps it out of the hot fault-around windows that
 * the startup/dot benches page in (belt-and-suspenders alongside
 * `startup.order` regen — survives mangling-hash drift).
 */
export function runCommandCreateFakeTemporaryNodeExecutable(
  path: Pinned<Buf>,
  optionalBunPath: Ref<Bytes>,
): true | ThrownInstallErrorError {
  "use cold";
  // If we are already running as "node", the path should exist
  if (PRETEND_TO_BE_NODE[0]) return true;
  const argv2 = argvGet(argv(), 0) ?? zStrFromSliceWithNul(letters("bun\u0000"));
  const dir = runCommandBunNodeDir();
  // PREFER `selfExePath()` OVER `argv[0]`: on a nested `--bun`, the
  // OUTER bun prepends `BUN_NODE_DIR` to `PATH` and the INNER bun is
  // execve'd with `argv[0] = <BUN_NODE_DIR>/bun` — exactly the shim
  // we're about to (re)write. Using that as the symlink target
  // produces `<BUN_NODE_DIR>/bun -> <BUN_NODE_DIR>/bun` (self-loop),
  // and the next `/usr/bin/env node` bails with ELOOP "Too many
  // levels of symbolic links" (#30711). `selfExePath()` readlinks
  // `/proc/self/exe` (Linux) / canonicalizes `_NSGetExecutablePath`
  // (macOS), so it always resolves to the REAL bun regardless of
  // how the process was invoked. It's memoized via `Once`, so the
  // cost is paid once per process.
  //
  // Ask the OS for the real absolute path first. Fall back to an
  // absolute `argv[0]` only if that fails — never trust a bare
  // `argv[0]` as the target here, because on nested `--bun` the
  // inner process's `argv[0]` IS `<BUN_NODE_DIR>/bun`.
  const result = caught(() => selfExePath(), ThrownErrorError);
  let argv0Z: Bytes;
  done: {
    if (!(result instanceof ThrownErrorError)) {
      const selfPath = result;
      if (selfPath.length !== 0) {
        optionalBunPath.value = selfPath;
        argv0Z = selfPath;
        break done;
      }
    }
    if (startsWith(argv2, dir)) return true;
    if (argv2.length > 0 && argv2[0] === ch("/")) {
      optionalBunPath.value = argv2;
      argv0Z = argv2;
    } else {
      // No usable target — propagate the OS error when we
      // have one, otherwise leave PATH unmodified.
      if (result instanceof ThrownErrorError) return new ThrownInstallErrorError(errorFromErrorError(result.error));
      // `selfExePath()` failed and `argv[0]` is the shim
      // under `BUN_NODE_DIR` (nested `--bun`). Using it as
      // the target would recreate the #30711 self-loop; the
      // OUTER bun already planted working shims and PATH, so
      // leave them untouched.
      return true;
    }
  }
  const links = zBoxFromVec(concat(dir, letters("/node")));
  const links2 = zBoxFromVec(concat(dir, letters("/bun")));
  // Don't trust attacker-created entries in a shared temp dir
  // (`BUN_NODE_DIR` lives under e.g. `/tmp`). Create it `0700`; if it
  // already exists, refuse to use it unless it's a directory we own
  // with no group/other write bits.
  const result2 = failureOf(() => mkdir(dir, 448), ThrownSysErrorError);
  if (!!(result2 instanceof ThrownSysErrorError)) {
    if (result2 instanceof ThrownSysErrorError && result2.error.getErrno() === SystemErrno.EEXIST) {
      const result = caught(() => lstat(dir), ThrownSysErrorError);
      done4: {
        if (!(result instanceof ThrownSysErrorError)) {
          const st = pinned(result.copy());
          if (kindFromMode(st.stMode) === FileKind.Directory && st.stUid === getuid() && (st.stMode & 18) === 0) break done4;
        }
        return true;
      }
    } else {
      return true;
    }
  }
  const all: Lasting<Bytes[]> = [links, links2];
  for (const dest of all) {
    let replaced: boolean = false;
    for (;;) {
      let result: true | ThrownSysErrorError;
      try {
        symlink(argv0Z, zBoxAsZstr(dest));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownSysErrorError)) break;
      if (result instanceof ThrownSysErrorError && result.error.getErrno() === SystemErrno.EEXIST) {
        // The dir is keyed only on the uid and GIT_SHA_SHORT, so two
        // different binaries built at the same commit (e.g.
        // side-by-side local builds being benchmarked)
        // collide here. Blindly reusing the existing link
        // would make every `--bun` child of the SECOND
        // binary silently exec the FIRST. Verify the target
        // before reusing; replace it once if stale.
        // Never remove a matching link: concurrent runs' scripts exec it.
        const buf = pinned(pathBufferPoolGet());
        let bufLives = true;
        try {
          let matches: boolean;
          try {
            const readlink2 = readlink(zBoxAsZstr(dest), buf.buf);
            matches = isSame(cut(buf.buf, 0, readlink2), argv0Z);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            matches = false;
          }
          if (matches || replaced) break;
          failureOf(() => unlink(zBoxAsZstr(dest)), ThrownSysErrorError);
          replaced = true;
        } finally {
          if (bufLives) buf.drop();
        }
      } else {
        return true;
      }
    }
  }
  if (path.length !== 0) {
    if (path.length === 0) unreachable();
    if (path.room[path.length - 1] !== DELIMITER) path.push(DELIMITER);
  }
  // The reason for the extra delim is because we are going to append the system PATH
  // later on. this is done by the caller, and explains why we are adding bun_node_dir
  // to the end of the path slice rather than the start.
  path.add(dir);
  path.push(DELIMITER);
  // Non-fatal: PATH stays as it is.
  // A hard link has no target to read back, so compare file identity instead.
  // As in the POSIX EEXIST branch: a rebuilt bun is a different file.
  // The reason for the extra delim is because we are going to append the system PATH
  // later on. this is done by the caller, and explains why we are adding bun_node_dir
  // to the end of the path slice rather than the start.
  return true;
}

/** Sets the variables that both `bun run` and lifecycle scripts have in their environment. */
export function runCommandSeedScriptEnv(envLoader: Pinned<Loader>): void {
  // Propagate --no-orphans / [run] noOrphans to the script's env so any
  // Bun process the script spawns enables its own watchdog. The env
  // loader snapshots `environ` before flag parsing runs, so the
  // `setenv()` in `enable()` isn't reflected here.
  if (isEnabled()) envLoader.map.put(letters("BUN_FEATURE_FLAG_NO_ORPHANS"), letters("1"));
  // we have no way of knowing what version they're expecting without
  // running the node executable; running the node executable is too
  // slow, so we will just hardcode it to LTS
  // the use of npm/? is copying yarn
  // e.g.
  // > "yarn/1.22.4 npm/? node/v12.16.3 darwin x64",
  envLoader.map.putDefault(letters("npm_config_user_agent"), bytesNear(new __AssertStr(CONCAT_STR).x));
  if (envLoader.get(letters("npm_execpath")) === null) {
    // we don't care if this fails
    const selfExe = caught(() => selfExePath(), ThrownErrorError);
    if (!(selfExe instanceof ThrownErrorError)) envLoader.map.putDefault(letters("npm_execpath"), selfExe);
  }
}

const BUN_HASH_TAG: Bytes = bytesOf(".bun-tag-");

export function buntaghashbufMake(buf: Bytes, patchHash: u64): Bytes {
  buf.set(BUN_HASH_TAG);
  const tmp = zeros(16);
  const digits = u64HexVarLower(tmp, patchHash);
  buf.set(digits, BUN_HASH_TAG.length);
  const digitsLen = digits.length;
  buf[BUN_HASH_TAG.length + digitsLen] = 0;
  return cut(buf, 0, BUN_HASH_TAG.length + digitsLen);
}

export const ALIGNMENT_BYTES_TO_REPEAT_BUFFER: Bytes = zeros(144);
export const invalid_package_id: u32 = INVALID_PACKAGE_ID;
export const invalid_dependency_id: u32 = INVALID_DEPENDENCY_ID;
export const bun_hash_tag: Bytes = BUN_HASH_TAG;

export function alignerWrite(writer: Pinned<StreamType>, pos: u64): usize {
  "use inline";
  const toWrite = alignerSkipAmount(usizeOf(pos));
  const remainder = cut(ALIGNMENT_BYTES_TO_REPEAT_BUFFER, 0, Math.min(toWrite, 144));
  writer.writeAllBytes(remainder);
  return toWrite;
}

/**
 * Runtime-alignment variant of `Aligner::write` for call sites that
 * compute `align_of::<T>()` at the caller (callers without a nameable
 * `T` pass the alignment as a value).
 */
export function alignerWriteWithAlign(align: usize, writer: Pinned<StreamType>, pos: u64): usize {
  "use inline";
  const toWrite = alignerSkipAmountWithAlign(align, usizeOf(pos));
  const remainder = cut(ALIGNMENT_BYTES_TO_REPEAT_BUFFER, 0, Math.min(toWrite, 144));
  writer.writeAllBytes(remainder);
  return toWrite;
}

export function alignerSkipAmount(pos: usize): usize {
  return alignerSkipAmountWithAlign(8, pos);
}

export function alignerSkipAmount_U8(pos: usize): usize {
  return alignerSkipAmountWithAlign(1, pos);
}

function alignerSkipAmountWithAlign(align: usize, pos: usize): usize {
  return nextMultipleOf(pos, align) - pos;
}

export const enum Origin {
  Local,
  Npm,
  Tarball,
}

export class ExtractDataJson implements Value {
  constructor(
    readonly path: Bytes,
    readonly buf: Pinned<Buf>,
  ) {}
}

export class ExtractData implements Value {
  constructor(
    public url: Bytes,
    public resolved: Bytes,
    public json: ExtractDataJson | null,
    /**
     * Integrity hash computed from the raw tarball bytes.
     * Used for HTTPS/local tarball dependencies where the hash
     * is not available from a registry manifest.
     */
    readonly integrity: Inline<Pinned<Integrity>>,
  ) {}

  moved(): ExtractData {
    return new ExtractData(this.url, this.resolved, this.json, this.integrity.moved());
  }
}

/**
 * `path` is an owned, growable buffer. An earlier draft modelled it as a
 * borrowed `*const [u8]` raw slice with `Copy` semantics, which broke
 * ownership: callers push into this buffer; the raw-ptr version cannot grow
 * and aliases caller memory with no lifetime. Own the buffer.
 */
export class DependencyInstallContext implements Value {
  constructor(
    readonly treeId: u32,
    readonly path: Pinned<Buf>,
    readonly dependencyId: u32,
  ) {}
}

export const enum TaskCallbackContextKind {
  Dependency,
  DependencyInstallContext,
  IsolatedPackageInstallContext,
  RootDependency,
  RootRequestId,
  /** Install phase, parked on a git clone. `dependencyId` may resolve to another package. */
  GitCheckout,
}
export type TaskCallbackContext =
  | { readonly kind: TaskCallbackContextKind.Dependency; readonly value: u32 }
  | { readonly kind: TaskCallbackContextKind.DependencyInstallContext; readonly value: DependencyInstallContext }
  | { readonly kind: TaskCallbackContextKind.IsolatedPackageInstallContext; readonly value: u32 }
  | { readonly kind: TaskCallbackContextKind.RootDependency; readonly value: u32 }
  | { readonly kind: TaskCallbackContextKind.RootRequestId }
  | { readonly kind: TaskCallbackContextKind.GitCheckout; readonly dependencyId: u32; readonly packageId: u32 };
