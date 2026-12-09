"use on demand";
import { type Bytes, NOTHING, isText } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { letters, u64 } from "dough";
import { ParseIntError, ThrownParseIntError, parseInt } from "./fmt.ts";
import { eqlAnyCaseInsensitiveAscii } from "./index.ts";
import { debugWarn } from "./output.ts";
import { u64TryFromTryFrom, u64TryFromWide } from "../common/answers.ts";
import { getenvZ } from "../model/core/util.ts";

const FALSY: Lasting<Bytes[]> = [NOTHING, letters("0"), letters("false"), letters("no"), letters("off")];

export function stringIsTruthy(s: Bytes): boolean {
  "use inline";
  return !eqlAnyCaseInsensitiveAscii(s, FALSY);
}

class TextVariable {
  /** `undefined`: not loaded yet. `null`: not set. */
  private cached: Bytes | null | undefined = undefined;

  constructor(
    readonly key: Bytes,
    private readonly fallback: Bytes | null = null,
  ) {}

  get(): Bytes | null {
    let value = this.cached;
    if (value === undefined) this.cached = value = getenvZ(this.key);
    return value ?? this.fallback;
  }

  getNotEmpty(): Bytes | null {
    const value = this.get();
    return value !== null && value.length !== 0 ? value : null;
  }
}

class BooleanVariable {
  /** `undefined`: not loaded yet. `null`: not set. */
  private cached: boolean | null | undefined = undefined;

  constructor(
    readonly key: Bytes,
    private readonly fallback: boolean | null = false,
  ) {}

  get(): boolean | null {
    let value = this.cached;
    if (value === undefined) {
      const text = getenvZ(this.key);
      this.cached = value = text !== null ? stringIsTruthy(text) : null;
    }
    return value ?? this.fallback;
  }
}

class DeserOpts implements Value {
  constructor(
    readonly errorHandling: ErrorHandling,
    readonly emptyStringAs: EmptyStringAs,
  ) {}
}

/**
 * Control how deserializing and deserialization errors are handled.
 *
 * Note that deserialization errors cannot panic. If you need more robust means of
 * handling inputs, consider not using environment variables.
 */
const enum ErrorHandling {
  /** debug_warn on deserialization errors. */
  DebugWarn,
  /** Ignore deserialization errors and treat the variable as not set. */
  NotSet,
  /**
   * Formatting errors are treated as truthy values.
   *
   * If this library fails to parse the value as an integer and truthy cast is
   * enabled, truthy values will be set to 1 or 0.
   *
   * Note: Most values are considered truthy, except for "", "0", "false", "no",
   * and "off".
   */
  TruthyCast,
}

/** Control what empty strings are treated as. */
const enum EmptyStringAsKind {
  /** Empty strings are handled as the given value. */
  Value,
  /** Empty strings are treated as deserialization errors. */
  Erroneous,
}
type EmptyStringAs = { readonly kind: EmptyStringAsKind.Value; readonly value: u64 } | { readonly kind: EmptyStringAsKind.Erroneous };

const DESER_OPTS_DEFAULT: DeserOpts = new DeserOpts(ErrorHandling.DebugWarn, { kind: EmptyStringAsKind.Erroneous });

/** The value meaning an environment variable that hasn't been loaded yet. */
const UNKNOWN_SENTINEL: u64 = 0xffffffffffffffffn;

/** The unique value representing an environment variable that is not set. */
const NOT_SET_SENTINEL: u64 = 0xfffffffffffffffen; // 0xffffffffffffffffn - 1n

class UnsignedVariable {
  private cached: u64 = UNKNOWN_SENTINEL;

  constructor(
    readonly key: Bytes,
    private readonly fallback: u64 | null = null,
    private readonly opts: DeserOpts = DESER_OPTS_DEFAULT,
  ) {}

  get(): u64 | null {
    const value = this.cached;
    if (value === UNKNOWN_SENTINEL) return this.parse(getenvZ(this.key)) ?? this.fallback;
    return value === NOT_SET_SENTINEL ? this.fallback : value;
  }

  private parse(rawEnv: Bytes | null): u64 | null {
    if (rawEnv === null) {
      this.cached = NOT_SET_SENTINEL;
      return null;
    }
    if (isText(rawEnv, "")) {
      const emptyStringAs = this.opts.emptyStringAs;
      if (emptyStringAs.kind === EmptyStringAsKind.Value) {
        const v = emptyStringAs.value;
        this.cached = v;
        return v;
      }
      return this.handleError(rawEnv, "is an empty string");
    }
    // Distinguishes Overflow vs InvalidCharacter; '-0'→0, '-N'→Overflow,
    // leading/trailing-`_` reject.
    const formatted = caught(() => parseInt(rawEnv, 10, u64TryFromTryFrom, u64TryFromWide), ThrownParseIntError);
    if (formatted instanceof ThrownParseIntError) {
      if (formatted instanceof ThrownParseIntError && formatted.error === ParseIntError.Overflow)
        return this.handleError(rawEnv, "overflows u64");
      return this.handleError(rawEnv, "is not a valid integer");
    }
    if (formatted === NOT_SET_SENTINEL || formatted === UNKNOWN_SENTINEL) return this.handleError(rawEnv, "is a reserved value");
    this.cached = formatted;
    return formatted;
  }

  private handleError(rawEnv: Bytes, reason: string): u64 | null {
    switch (this.opts.errorHandling) {
      case ErrorHandling.DebugWarn:
        debugWarn(`Environment variable '${asUtf8(this.key)}' has value '${asUtf8(rawEnv)}' which ${reason}.`);
        this.cached = NOT_SET_SENTINEL;
        return null;
      case ErrorHandling.NotSet:
        this.cached = NOT_SET_SENTINEL;
        return null;
      default:
        if (stringIsTruthy(rawEnv)) {
          this.cached = 1n;
          return 1n;
        }
        this.cached = 0n;
        return 0n;
    }
  }
}

export const AGENT = new TextVariable(letters("AGENT"));
export const ANDROID_ROOT = new TextVariable(letters("ANDROID_ROOT"));
export const BUN_AGENT_RULE_DISABLED = new BooleanVariable(letters("BUN_AGENT_RULE_DISABLED"));
// For the tests (`bun_bundler::bytecode_order::names_out`): a build with `--bytecode-order`, and a compiled executable
// that writes an order file (`%p` as in its path), write what they call each function here, to be compared.
export const BUN_BYTECODE_ORDER_NAMES_OUT = new TextVariable(letters("BUN_BYTECODE_ORDER_NAMES_OUT"));
export const BUN_COMPILE_TARGET_TARBALL_URL = new TextVariable(letters("BUN_COMPILE_TARGET_TARBALL_URL"));
// JavaScriptCore's option of that name: the engine logs the phases of an AOT build. The front end logs its stages beside them.
export const BUN_JSC_LOGAOTPHASETIMES = new BooleanVariable(letters("BUN_JSC_logAOTPhaseTimes"));
export const BUN_CONFIG_DISABLE_COPY_FILE_RANGE = new BooleanVariable(letters("BUN_CONFIG_DISABLE_COPY_FILE_RANGE"));
export const BUN_CONFIG_DISABLE_IOCTL_FICLONERANGE = new BooleanVariable(letters("BUN_CONFIG_DISABLE_ioctl_ficlonerange"));
// Idle timeout for HTTP client sockets (fetch / `bun install`), in seconds.
// The timer is armed when the socket opens and re-armed on every read/write;
// if it fires the request fails with `error.Timeout`. Covers the TLS
// handshake through the response body. 0 disables. See `src/http/lib.rs`.
export const BUN_CONFIG_HTTP_IDLE_TIMEOUT = new UnsignedVariable(letters("BUN_CONFIG_HTTP_IDLE_TIMEOUT"), 300n);
export const BUN_CRASH_REPORT_URL = new TextVariable(letters("BUN_CRASH_REPORT_URL"));
export const BUN_AOT_VERBOSE = new BooleanVariable(letters("BUN_AOT_VERBOSE"));
export const BUN_AOT_WRITES_PROGRAM_ALONE = new BooleanVariable(letters("BUN_AOT_WRITES_PROGRAM_ALONE"));
export const BUN_DEBUG_ALL = new BooleanVariable(letters("BUN_DEBUG_ALL"), null);
// Testing hook for `bun build --compile`: force `hostUsesNixStoreInterpreter()`
// to return true without mutating `/etc/NIXOS` on the shared rootfs. Used by
// `test/regression/issue/29290.test.ts` to exercise the Nix-host branch.
export const BUN_DEBUG_FORCE_NIX_HOST = new BooleanVariable(letters("BUN_DEBUG_FORCE_NIX_HOST"));
export const BUN_DEBUG_QUIET_LOGS = new BooleanVariable(letters("BUN_DEBUG_QUIET_LOGS"), null);
// Testing hook for `bun build --compile --aot --trim`: the build also writes, under this name, the executable that the
// same command line makes without `--trim`, so a test that holds the two against each other compiles its program once.
export const BUN_DEBUG_TEST_UNTRIMMED_OUTFILE = new TextVariable(letters("BUN_DEBUG_TEST_UNTRIMMED_OUTFILE"));
// Testing hook for `bun test --aot`, which takes no developer flags: words of the compiler, split at commas, as `bun build` takes them.
// `disable=flow-results` builds tests as a program that is too large to analyze is built.
export const BUN_DEBUG_TEST_AOT_WORDS = new TextVariable(letters("BUN_DEBUG_TEST_AOT_WORDS"));
// Testing hook for `bun run --aot` and `bun test --aot`: `shared-memory` or `deleted` is the first kind of file they try for the
// compiled program, as where the kinds before it do not work.
export const BUN_DEBUG_TEST_AOT_PROGRAM_FILE = new TextVariable(letters("BUN_DEBUG_TEST_AOT_PROGRAM_FILE"));
// How long `bun check` runs before it draws its progress line (default 300), so a test can see the line on a small project.
export const BUN_DEBUG_TEST_CHECK_PROGRESS_DELAY_MS = new UnsignedVariable(letters("BUN_DEBUG_TEST_CHECK_PROGRESS_DELAY_MS"));
export const BUN_DEV_SERVER_TEST_RUNNER = new TextVariable(letters("BUN_DEV_SERVER_TEST_RUNNER"));
// Opt-in: when truthy, Bun watches its original parent pid and exits as soon
// as that process dies (even if the parent was SIGKILLed and couldn't forward
// a signal), and on its own clean exit recursively SIGKILLs every descendant
// so nothing it spawned outlives it. See `src/io/ParentDeathWatchdog.rs`.
export const BUN_FEATURE_FLAG_NO_ORPHANS = new BooleanVariable(letters("BUN_FEATURE_FLAG_NO_ORPHANS"));
export const BUN_FEATURE_FLAG_DUMP_CODE = new TextVariable(letters("BUN_FEATURE_FLAG_DUMP_CODE"));
// TODO(markovejnovic): It's unclear why the default here is 100_000, but this was legacy behavior
// so we'll keep it for now.
export const BUN_INOTIFY_COALESCE_INTERVAL = new UnsignedVariable(letters("BUN_INOTIFY_COALESCE_INTERVAL"), 0x186a0n);
export const BUN_INSPECT = new TextVariable(letters("BUN_INSPECT"), NOTHING);
export const BUN_INSPECT_CONNECT_TO = new TextVariable(letters("BUN_INSPECT_CONNECT_TO"), NOTHING);
export const BUN_INSPECT_PRELOAD = new TextVariable(letters("BUN_INSPECT_PRELOAD"));
export const BUN_INSTALL = new TextVariable(letters("BUN_INSTALL"));
export const BUN_INSTALL_BIN = new TextVariable(letters("BUN_INSTALL_BIN"));
export const BUN_INSTALL_GLOBAL_DIR = new TextVariable(letters("BUN_INSTALL_GLOBAL_DIR"));
// Minimum response `Content-Length` (in bytes) for `bun install` to
// stream a tarball directly into the extractor instead of buffering the
// whole body first. Smaller tarballs stay on the buffered path where
// the fixed overhead of the resumable state machine isn't worth it.
export const BUN_INSTALL_STREAMING_MIN_SIZE = new UnsignedVariable(letters("BUN_INSTALL_STREAMING_MIN_SIZE"), 0x200000n);
// Compressed bytes to buffer in `TarballStream.incoming` before the HTTP
// thread schedules a drain; collapses the per-chunk thread-pool futex wake
// into roughly one per `threshold` bytes.
export const BUN_INSTALL_STREAMING_DRAIN_THRESHOLD = new UnsignedVariable(letters("BUN_INSTALL_STREAMING_DRAIN_THRESHOLD"), 0x40000n);
export const BUN_OPTIONS = new TextVariable(letters("BUN_OPTIONS"));
export const BUN_RUNTIME_TRANSPILER_CACHE_PATH = new TextVariable(letters("BUN_RUNTIME_TRANSPILER_CACHE_PATH"));
// Drain the event loop after a file's tests finish so node-style
// `process.on('exit')` checks (e.g. common.mustCall) see completed async work.
// Opt-in for the vendored node:test suite and run() children.
export const BUN_TEST_DRAIN_EVENT_LOOP = new BooleanVariable(letters("BUN_TEST_DRAIN_EVENT_LOOP"));
export const BUN_TMPDIR = new TextVariable(letters("BUN_TMPDIR"));
export const BUN_WATCHER_TRACE = new TextVariable(letters("BUN_WATCHER_TRACE"));
export const CI = new BooleanVariable(letters("CI"), null);
export const CI_COMMIT_SHA = new TextVariable(letters("CI_COMMIT_SHA"));
export const CI_JOB_URL = new TextVariable(letters("CI_JOB_URL"));
export const CLAUDE_CODE_AGENT_RULE_DISABLED = new BooleanVariable(letters("CLAUDE_CODE_AGENT_RULE_DISABLED"));
export const CLAUDECODE = new BooleanVariable(letters("CLAUDECODE"));
export const COLORTERM = new TextVariable(letters("COLORTERM"));
export const COLUMNS = new UnsignedVariable(letters("COLUMNS"));
export const CURSOR_AGENT_RULE_DISABLED = new BooleanVariable(letters("CURSOR_AGENT_RULE_DISABLED"));
export const CURSOR_TRACE_ID = new BooleanVariable(letters("CURSOR_TRACE_ID"));
// TODO(markovejnovic): We should support enums in this library, and force_color's usage is,
// indeed, an enum. The 80-20 is to make it an unsigned value (which also works well).
export const FORCE_COLOR = new UnsignedVariable(
  letters("FORCE_COLOR"),
  null,
  new DeserOpts(ErrorHandling.TruthyCast, { kind: EmptyStringAsKind.Value, value: 1n }),
);
export const FPATH = new TextVariable(letters("fpath"));
export const GIT_SHA = new TextVariable(letters("GIT_SHA"));
export const GITHUB_ACTIONS = new BooleanVariable(letters("GITHUB_ACTIONS"));
export const GITHUB_REPOSITORY = new TextVariable(letters("GITHUB_REPOSITORY"));
export const GITHUB_RUN_ID = new TextVariable(letters("GITHUB_RUN_ID"));
export const GITHUB_SERVER_URL = new TextVariable(letters("GITHUB_SERVER_URL"));
export const GITHUB_SHA = new TextVariable(letters("GITHUB_SHA"));
export const GITHUB_WORKSPACE = new TextVariable(letters("GITHUB_WORKSPACE"));
export const HOME = new TextVariable(letters("HOME"));
export const IS_BUN_AUTO_UPDATE = new BooleanVariable(letters("IS_BUN_AUTO_UPDATE"));
export const NO_COLOR = new BooleanVariable(letters("NO_COLOR"));
export const NODE_CHANNEL_FD = new TextVariable(letters("NODE_CHANNEL_FD"));
export const NODE_CHANNEL_SERIALIZATION_MODE = new TextVariable(letters("NODE_CHANNEL_SERIALIZATION_MODE"));
// Set by `bunx` for the `bun add` it spawns, to the directory that `bun add` installs into.
// A command that inherits it but runs in any other directory ignores it.
export const BUN_INTERNAL_BUNX_INSTALL = new TextVariable(letters("BUN_INTERNAL_BUNX_INSTALL"));
// Set by `bun run` for a script named `check`, `lint` or `format`: the packages whose script of that
// name is running. In those, `bun check` is the type checker and not the script again.
export const BUN_INTERNAL_SCRIPTS_OF_COMMANDS = new TextVariable(letters("BUN_INTERNAL_SCRIPTS_OF_COMMANDS"));
// What a Bun that has `bun check` and not the other two sets in its place. Only read.
export const BUN_INTERNAL_CHECK_SCRIPTS = new TextVariable(letters("BUN_INTERNAL_CHECK_SCRIPTS"));
export const NODE_PENDING_DEPRECATION = new TextVariable(letters("NODE_PENDING_DEPRECATION"));
export const NODE_PRESERVE_SYMLINKS_MAIN = new BooleanVariable(letters("NODE_PRESERVE_SYMLINKS_MAIN"));
export const NPM_LIFECYCLE_EVENT = new TextVariable(letters("npm_lifecycle_event"));
export const NPM_PACKAGE_JSON = new TextVariable(letters("npm_package_json"));
export const PATH = new TextVariable(letters("PATH"));
export const PWD = new TextVariable(letters("PWD"));
export const REPL_ID = new BooleanVariable(letters("REPL_ID"));
export const RUNNER_DEBUG = new BooleanVariable(letters("RUNNER_DEBUG"));
export const SHELL = new TextVariable(letters("SHELL"));
export const TEMP = new TextVariable(letters("TEMP"));
export const TERM = new TextVariable(letters("TERM"));
export const TERM_PROGRAM = new TextVariable(letters("TERM_PROGRAM"));
export const TMP = new TextVariable(letters("TMP"));
export const TMPDIR = new TextVariable(letters("TMPDIR"));
export const TMUX = new TextVariable(letters("TMUX"));
export const USER = new TextVariable(letters("USER"));
// XDG Base Directory Specification variables.
// For some reason, legacy usage respected these even on Windows. To avoid compatibility issues,
// we respect them too.
export const XDG_CACHE_HOME = new TextVariable(letters("XDG_CACHE_HOME"));
export const XDG_CONFIG_HOME = new TextVariable(letters("XDG_CONFIG_HOME"));
export const XDG_DATA_HOME = new TextVariable(letters("XDG_DATA_HOME"));
export const ZDOTDIR = new TextVariable(letters("ZDOTDIR"));
export const BUN_ASSUME_PERFECT_INCREMENTAL = new BooleanVariable(letters("BUN_ASSUME_PERFECT_INCREMENTAL"), null);
export const BUN_BE_BUN = new BooleanVariable(letters("BUN_BE_BUN"));
// Disable "nativeDependencies"
export const BUN_FEATURE_FLAG_DISABLE_NATIVE_DEPENDENCY_LINKER = new BooleanVariable(
  letters("BUN_FEATURE_FLAG_DISABLE_NATIVE_DEPENDENCY_LINKER"),
);
// Disable "ignoreScripts" in package.json
export const BUN_FEATURE_FLAG_DISABLE_IGNORE_SCRIPTS = new BooleanVariable(letters("BUN_FEATURE_FLAG_DISABLE_IGNORE_SCRIPTS"));
export const BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER = new BooleanVariable(letters("BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER"));
export const BUN_FEATURE_FLAG_DISABLE_SETTLED_FORMAT = new BooleanVariable(letters("BUN_FEATURE_FLAG_DISABLE_SETTLED_FORMAT"));
export const BUN_FEATURE_FLAG_DISABLE_ISOLATION_SOURCE_CACHE = new BooleanVariable(
  letters("BUN_FEATURE_FLAG_DISABLE_ISOLATION_SOURCE_CACHE"),
);
export const BUN_FEATURE_FLAG_DISABLE_INSTALL_INDEX = new BooleanVariable(letters("BUN_FEATURE_FLAG_DISABLE_INSTALL_INDEX"));
// Disable streaming tarball extraction in `bun install`. When disabled,
// the whole .tgz is buffered in memory before being decompressed and
// extracted. Useful for bisecting streaming-specific bugs.
export const BUN_FEATURE_FLAG_DISABLE_STREAMING_INSTALL = new BooleanVariable(letters("BUN_FEATURE_FLAG_DISABLE_STREAMING_INSTALL"));
export const BUN_FEATURE_FLAG_DISABLE_MEMFD = new BooleanVariable(letters("BUN_FEATURE_FLAG_DISABLE_MEMFD"));
// No `openat2` or `O_RESOLVE_BENEATH`, as on a kernel without them. For seccomp policies that kill on `openat2`.
export const BUN_FEATURE_FLAG_DISABLE_RESOLVE_BENEATH = new BooleanVariable(letters("BUN_FEATURE_FLAG_DISABLE_RESOLVE_BENEATH"));
// Fall back to the scalar byte-at-a-time VLQ decode in
// bun_sourcemap::mapping::parse (skips the Highway-dispatched path).
export const BUN_FEATURE_FLAG_DISABLE_SIMD_SOURCEMAP = new BooleanVariable(letters("BUN_FEATURE_FLAG_DISABLE_SIMD_SOURCEMAP"));
// Set by the test harness so stderr assertions don't flake on slow CI filesystems.
export const BUN_DISABLE_SLOW_FILESYSTEM_WARNING = new BooleanVariable(letters("BUN_DISABLE_SLOW_FILESYSTEM_WARNING"));
export const BUN_DISABLE_SLOW_LIFECYCLE_SCRIPT_LOGGING = new BooleanVariable(letters("BUN_DISABLE_SLOW_LIFECYCLE_SCRIPT_LOGGING"));
export const BUN_FEATURE_FLAG_DISABLE_SOURCE_MAPS = new BooleanVariable(letters("BUN_FEATURE_FLAG_DISABLE_SOURCE_MAPS"));
export const BUN_FEATURE_FLAG_DISABLE_SQL_AUTO_PIPELINING = new BooleanVariable(letters("BUN_FEATURE_FLAG_DISABLE_SQL_AUTO_PIPELINING"));
// Offer "h2" in the fetch() TLS ALPN list and speak HTTP/2 when the
// server selects it. Off by default while the client implementation
// matures. `--experimental-http2-fetch` is the CLI equivalent.
export const BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT = new BooleanVariable(letters("BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT"));
// Honor `Alt-Svc: h3` from fetch() responses: subsequent requests to the
// same origin go over QUIC/HTTP-3 instead of TCP. Off by default while
// the client implementation matures. `--experimental-http3-fetch` is the
// CLI equivalent.
export const BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT = new BooleanVariable(letters("BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT"));
export const BUN_FEATURE_FLAG_FORCE_WINDOWS_JUNCTIONS = new BooleanVariable(letters("BUN_FEATURE_FLAG_FORCE_WINDOWS_JUNCTIONS"));
export const BUN_INTERNAL_BUNX_HAS_COPY = new BooleanVariable(letters("BUN_INTERNAL_BUNX_HAS_COPY"));
// Test-only: bypass the stdin isatty gate in `bun update --interactive` so
// tests can drive the multi-select by writing keystrokes to a pipe.
export const BUN_INTERNAL_INTERACTIVE_ASSUME_TTY = new BooleanVariable(letters("BUN_INTERNAL_INTERACTIVE_ASSUME_TTY"));
export const BUN_INTERNAL_SUPPRESS_CRASH_IN_BUN_RUN = new BooleanVariable(letters("BUN_INTERNAL_SUPPRESS_CRASH_IN_BUN_RUN"));
export const BUN_FEATURE_FLAG_LAST_MODIFIED_PRETEND_304 = new BooleanVariable(letters("BUN_FEATURE_FLAG_LAST_MODIFIED_PRETEND_304"));
export const BUN_NO_CODESIGN_MACHO_BINARY = new BooleanVariable(letters("BUN_NO_CODESIGN_MACHO_BINARY"));
