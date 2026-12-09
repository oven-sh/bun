"use on demand";
import { Buf, repeated } from "../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { positionFrom } from "../../rust/lists.ts";
import { type Aim, aim, aimed } from "../../rust/pointers.ts";
import { addToWord, beginOnce, endOnce, makeOnce, takeLock } from "../../rust/threads.ts";
import { type SliceOf, Vec, only, pinned } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { Atomic, Ordered, Relaxed, addressOfElement, catchUp, int, isArm64, letters, u64 } from "dough";
import { Store, ThrownBundlerErrorError, ThrownResolverErrorError, ThrownRuntimeErrorError, ThrownToUTF16Error } from "../ahead.ts";
import { OS, operatingSystemNameString } from "./env.ts";
import { CACHE, cFieldBytes } from "./index.ts";
import { Destination, printTintedTo } from "./output.ts";
import { Version, mutexLock, newMutex_VecFn, zStrFromCstr } from "./util.ts";
import type { Load } from "../bundler/bundle-v2.ts";
import type { IntermediateOutput } from "../bundler/chunk.ts";
import { type AutoBitSet, copyAutoBitSet } from "../collections/bit-set.ts";
import {
  dropAsyncHTTP,
  dropErrorReportRequest,
  dropGitSubprocess,
  dropHtmlBundleRoute,
  dropJSMySQLConnection,
  dropJSMySQLQuery,
  dropPostgresSQLConnection,
  dropPostgresSQLQuery,
  dropProcess,
  dropServePlugins,
  dropStaticPipeWriterStateBoxU8s,
  dropStaticRoute,
  dropUnrefSourceMapRequest,
  dropWebcoreTypesBlob,
  dropWebcoreTypesStoreStore,
} from "../common/members.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import type { AsyncHTTP } from "../http/async-http.ts";
import type { GitSubprocess } from "../install/git-runner.ts";
import type { LifecycleScriptSubprocess } from "../install/lifecycle-script-runner.ts";
import type { Package } from "../install/lockfile/package.ts";
import type { NodeModulesFolder, PackageInstaller } from "../install/package-installer.ts";
import { ThrownJsPrinterErrorError } from "../js-printer/error.ts";
import type { Blob } from "../jsc/webcore-types.ts";
import { exit, raiseIgnoringPanicHandlerRaw } from "../model/core.ts";
import { uname } from "../model/core/ffi.ts";
import { newOnce } from "../model/core/util.ts";
import type { Path } from "../paths/index.ts";
import type { RefPtr } from "../ptr/index.ts";
import type { ExtOrder } from "../resolver/options.ts";
import type { Resolver } from "../resolver/resolver.ts";
import type { BundleJs } from "../runtime/api/js-bundle-completion-task.ts";
import type { ErrorReportRequest } from "../runtime/bake/dev-server/error-report-request.ts";
import type { UnrefSourceMapRequest } from "../runtime/bake/dev-server/http.ts";
import type { RuntimeState } from "../runtime/jsc-hooks.ts";
import type { Route } from "../runtime/server/htmlbundle.ts";
import type { ServePlugins } from "../runtime/server/server-body.ts";
import type { StaticRoute } from "../runtime/server/static-route.ts";
import type { PrettyFormatFormatter } from "../runtime/test-runner/pretty-format.ts";
import type { Process } from "../spawn/process.ts";
import type { State } from "../spawn/static-pipe-writer.ts";
import type { JSMySQLConnection } from "../sql-jsc/mysql/jsmy-sqlconnection.ts";
import type { JSMySQLQuery } from "../sql-jsc/mysql/jsmy-sqlquery.ts";
import type { PostgresSQLConnection } from "../sql-jsc/postgres/postgres-sqlconnection.ts";
import type { PostgresSQLQuery } from "../sql-jsc/postgres/postgres-sqlquery.ts";
import type { BodyReaderMixin } from "../uws-sys/body-reader-mixin.ts";

const CA_STORE_FLAGS: [Bytes, Bytes, Bytes] = [letters("--use-system-ca"), letters("--use-openssl-ca"), letters("--use-bundled-ca")];

const CA_STORE_FLAG_TABLE: Lasting<Bytes[]> = [CA_STORE_FLAGS[0], CA_STORE_FLAGS[1], CA_STORE_FLAGS[2]];

function dropBodyReaderMixinErrorReportRequest(bodyReaderMixin: Pinned<BodyReaderMixin<ErrorReportRequest>>): void {
  dropErrorReportRequest(bodyReaderMixin.handler);
}

function dropBodyReaderMixinUnrefSourceMapRequest(bodyReaderMixin: Pinned<BodyReaderMixin<UnrefSourceMapRequest>>): void {
  dropUnrefSourceMapRequest(bodyReaderMixin.handler);
}

/** `&mut T`, with a field that gets its value back on drop. */
export class SetForScope<T_, V> implements Value {
  constructor(
    public target: T_,
    readonly field: (a: T_) => Aim<V>,
    public saved: V,
  ) {}

  moved(): SetForScope<T_, V> {
    return new SetForScope<T_, V>(this.target, this.field, this.saved);
  }

  static new<T_, V>(target: T_, field: (a: T_) => Aim<V>, value: V): Pinned<SetForScope<T_, V>> {
    "use inline";
    const to = field(target);
    const saved = aimed<V>(to);
    aim<V>(to, value);
    return new SetForScope<T_, V>(target, field, saved);
  }

  /** For a field that the scope sets later, or not at all. */
  static saving<T_, V>(target: T_, field: (a: T_) => Aim<V>): Pinned<SetForScope<T_, V>> {
    "use inline";
    const saved = aimed<V>(field(target));
    return new SetForScope<T_, V>(target, field, saved);
  }

  drop(this: Pinned<SetForScope<T_, V>>): void {
    "use inline";
    const to = this.field(this.target);
    const old = aimed<V>(to);
    aim<V>(to, this.saved);
    this.saved = old;
  }

  [Symbol.dispose](this: Pinned<SetForScope<T_, V>>): void {
    "use inline";
    this.drop();
  }
}

/** `&mut T`, with a field that gets its value back on drop. */
export class SetForScopePackageInstallerNodeModulesFolderFn implements Value {
  constructor(
    readonly target: Pinned<PackageInstaller>,
    readonly field: (a: Pinned<PackageInstaller>) => Pinned<NodeModulesFolder>,
    readonly saved: Inline<Pinned<NodeModulesFolder>>,
  ) {}

  moved(): SetForScopePackageInstallerNodeModulesFolderFn {
    return new SetForScopePackageInstallerNodeModulesFolderFn(this.target, this.field, this.saved.moved());
  }

  static new(
    target: Pinned<PackageInstaller>,
    field: (a: Pinned<PackageInstaller>) => Pinned<NodeModulesFolder>,
    value: Pinned<NodeModulesFolder>,
  ): Pinned<SetForScopePackageInstallerNodeModulesFolderFn> {
    "use inline";
    field(target).swapWith(value);
    return new SetForScopePackageInstallerNodeModulesFolderFn(target, field, value.moved());
  }

  drop(this: Pinned<SetForScopePackageInstallerNodeModulesFolderFn>): void {
    this.field(this.target).swapWith(this.saved);
  }

  [Symbol.dispose](this: Pinned<SetForScopePackageInstallerNodeModulesFolderFn>): void {
    "use inline";
    this.drop();
  }
}

/** `&mut T`, with a field that gets its value back on drop. */
export class SetForScopePrettyFormatFormatterJSGlobalObjectFn implements Value {
  constructor(
    public target: Pinned<PrettyFormatFormatter>,
    readonly field: (a: Pinned<PrettyFormatFormatter>) => void,
  ) {}

  static new(
    target: Pinned<PrettyFormatFormatter>,
    field: (a: Pinned<PrettyFormatFormatter>) => void,
  ): Pinned<SetForScopePrettyFormatFormatterJSGlobalObjectFn> {
    "use inline";
    field(target);
    return new SetForScopePrettyFormatFormatterJSGlobalObjectFn(target, field);
  }

  drop(this: Pinned<SetForScopePrettyFormatFormatterJSGlobalObjectFn>): void {
    this.field(this.target);
  }

  [Symbol.dispose](this: Pinned<SetForScopePrettyFormatFormatterJSGlobalObjectFn>): void {
    "use inline";
    this.drop();
  }
}

/** `&mut T`, with a field that gets its value back on drop. */
export class SetForScope2<V> implements Value {
  constructor(
    readonly target: Resolver,
    readonly field: (a: Resolver) => Aim<V>,
    public saved: V,
  ) {}

  moved(): SetForScope2<V> {
    return new SetForScope2<V>(this.target, this.field, this.saved);
  }

  static new<V>(target: Resolver, field: (a: Resolver) => Aim<V>, value: V): Pinned<SetForScope2<V>> {
    "use inline";
    const to = field(target);
    const saved = aimed<V>(to);
    aim<V>(to, value);
    return new SetForScope2<V>(target, field, saved);
  }

  /** For a field that the scope sets later, or not at all. */
  static saving(target: Resolver, field: (a: Resolver) => Aim<ExtOrder>): Pinned<SetForScope2<ExtOrder>> {
    "use inline";
    const saved = aimed<ExtOrder>(field(target));
    return new SetForScope2<ExtOrder>(target, field, saved);
  }

  drop(this: Pinned<SetForScope2<V>>): void {
    "use inline";
    const to = this.field(this.target);
    const old = aimed<V>(to);
    aim<V>(to, this.saved);
    this.saved = old;
  }

  [Symbol.dispose](this: Pinned<SetForScope2<V>>): void {
    "use inline";
    this.drop();
  }
}

/**
 * Heap-allocate `value` and return the raw pointer.
 * Ownership transfers to the caller; pair with `destroy` or `take`.
 */
export function alloc(value: Pinned<Loader>): Pinned<Loader> | null {
  return value;
}

/**
 * Hand off an existing `Box<T>` as its raw pointer. Type-preserving — works
 * for `Box<[T]>`, `Box<dyn Trait>`, etc. Pair with `take` or `destroy`.
 *
 * NOT a leak — this is `Box.intoRaw`. Named `intoRaw` (not `leak`) so the
 * pairing with `take`/`destroy` (= `fromRaw`) reads correctly at call sites.
 */
export function intoRaw_BodyReaderMixinErrorReportRequest(
  boxed: Pinned<BodyReaderMixin<ErrorReportRequest>>,
): Pinned<BodyReaderMixin<ErrorReportRequest>> | null {
  "use inline";
  return boxed;
}

/**
 * Hand off an existing `Box<T>` as its raw pointer. Type-preserving — works
 * for `Box<[T]>`, `Box<dyn Trait>`, etc. Pair with `take` or `destroy`.
 *
 * NOT a leak — this is `Box.intoRaw`. Named `intoRaw` (not `leak`) so the
 * pairing with `take`/`destroy` (= `fromRaw`) reads correctly at call sites.
 */
export function intoRaw_BodyReaderMixinUnrefSourceMapRequest(
  boxed: Pinned<BodyReaderMixin<UnrefSourceMapRequest>>,
): Pinned<BodyReaderMixin<UnrefSourceMapRequest>> | null {
  "use inline";
  return boxed;
}

/**
 * Hand off an existing `Box<T>` as its raw pointer. Type-preserving — works
 * for `Box<[T]>`, `Box<dyn Trait>`, etc. Pair with `take` or `destroy`.
 *
 * NOT a leak — this is `Box.intoRaw`. Named `intoRaw` (not `leak`) so the
 * pairing with `take`/`destroy` (= `fromRaw`) reads correctly at call sites.
 */
export function intoRaw<T_>(boxed: T_): T_ | null {
  return boxed;
}

/**
 * Hand off an existing `Box<T>` as its raw pointer. Type-preserving — works
 * for `Box<[T]>`, `Box<dyn Trait>`, etc. Pair with `take` or `destroy`.
 *
 * NOT a leak — this is `Box.intoRaw`. Named `intoRaw` (not `leak`) so the
 * pairing with `take`/`destroy` (= `fromRaw`) reads correctly at call sites.
 */
export function intoRaw_LifecycleScriptSubprocess(boxed: LifecycleScriptSubprocess): LifecycleScriptSubprocess | null {
  "use inline";
  return boxed;
}

/**
 * Hand off an existing `Box<T>` as its raw pointer. Type-preserving — works
 * for `Box<[T]>`, `Box<dyn Trait>`, etc. Pair with `take` or `destroy`.
 *
 * NOT a leak — this is `Box.intoRaw`. Named `intoRaw` (not `leak`) so the
 * pairing with `take`/`destroy` (= `fromRaw`) reads correctly at call sites.
 */
export function intoRaw_Load(boxed: Load): Load | null {
  "use inline";
  return boxed;
}

/**
 * Hand off an existing `Box<T>` as its raw pointer. Type-preserving — works
 * for `Box<[T]>`, `Box<dyn Trait>`, etc. Pair with `take` or `destroy`.
 *
 * NOT a leak — this is `Box.intoRaw`. Named `intoRaw` (not `leak`) so the
 * pairing with `take`/`destroy` (= `fromRaw`) reads correctly at call sites.
 */
export function intoRaw_RuntimeState(boxed: RuntimeState): RuntimeState | null {
  "use inline";
  return boxed;
}

const HAS_WORKING_DIRECTORY_IN_EXECUTABLE: Lasting<boolean[]> = only<boolean>(false);

const WORKING_DIRECTORY_IN_EXECUTABLE: Gc<Ref<Bytes | null>> = new Ref<Bytes | null>(null);

/** Stores a value in a cell on drop. */
export class SetOnDrop implements Value {
  constructor(
    readonly cell: Aim<boolean>,
    public value: boolean,
  ) {}

  drop(this: Pinned<SetOnDrop>): void {
    aim<boolean>(this.cell, this.value);
  }

  [Symbol.dispose](this: Pinned<SetOnDrop>): void {
    "use inline";
    this.drop();
  }
}

/** Where `process.cwd()`, `path.resolve()` and the path arguments of `node:fs` and `Bun.file()` start, if not in the system's working directory. */
export function workingDirectoryInExecutable(): Bytes | null {
  "use inline";
  if (!Ordered.load(HAS_WORKING_DIRECTORY_IN_EXECUTABLE, 0)) return null;
  takeLock();
  return WORKING_DIRECTORY_IN_EXECUTABLE.value;
}

/**
 * Give up our owning `Box<T>` and return a `&mut T` whose lifetime the caller
 * picks (annotate it `&'static mut T` at the call site if the owner is
 * process-lifetime). The backing allocation's lifetime is now managed by
 * **something other than this scope**:
 *
 *   - an intrusive refcount on the payload (the trailing `deref()` / `unref()`
 *     reclaims via `Box.fromRaw` once the count hits zero),
 *   - a JSC `ExternalStringImpl` / `MarkedArrayBuffer` that owns the bytes and
 *     frees them on GC,
 *   - a `WeakPtr` table that may have outstanding aliases,
 *   - an enqueued work-pool task that reclaims in its `destroy()` / `run()`.
 *
 * This is **`Box.leak` by another name** — the machine code is identical — but
 * the call site reads as "ownership handed off to <named owner>", not "leaked".
 * Use this (with a comment naming the owner) instead of a bare `Box.leak`
 * whenever the allocation *is* reclaimed, just not here. A bare `Box.leak`
 * should be reserved for genuine process-lifetime statics that are never freed.
 *
 * Prefer a paired typed helper that owns *both* halves of the round-trip when
 * one applies (`WorkPool::schedule_owned`, …);
 * `release` is for the residual cases (intrusive-refcount finalizers, FFI
 * ownership protocols) where no such helper exists.
 */
export function release<T_>(boxed: T_): T_ {
  return boxed;
}

/** How many nanoseconds to keep the output hidden */
export const INITIAL_DELAY_NS: u64 = 0x1dcd6500n; // 500n * NS_PER_MS

/**
 * Reclaim ownership of a heap allocation previously produced by `alloc` /
 * `leak` (or any `Box.intoRaw`).
 */
export function take<T_>(ptr: T_ | null): T_ {
  return ptr!;
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_AsyncHTTP(ptr: AsyncHTTP | null): void {
  dropAsyncHTTP(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_BodyReaderMixinErrorReportRequest(ptr: Pinned<BodyReaderMixin<ErrorReportRequest>> | null): void {
  dropBodyReaderMixinErrorReportRequest(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_BodyReaderMixinUnrefSourceMapRequest(ptr: Pinned<BodyReaderMixin<UnrefSourceMapRequest>> | null): void {
  dropBodyReaderMixinUnrefSourceMapRequest(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy<U>(ptr: U | null): void {
  "use inline";
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_GitSubprocess(ptr: GitSubprocess | null): void {
  dropGitSubprocess(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_HtmlBundleRoute(ptr: Pinned<Route> | null): void {
  dropHtmlBundleRoute(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_JSMySQLConnection(ptr: JSMySQLConnection | null): void {
  dropJSMySQLConnection(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_JSMySQLQuery(ptr: JSMySQLQuery | null): void {
  dropJSMySQLQuery(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy2<T_ extends { drop(): void }>(ptr: T_ | null): void {
  "use inline";
  ptr!.drop();
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_PostgresSQLConnection(ptr: PostgresSQLConnection | null): void {
  dropPostgresSQLConnection(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_PostgresSQLQuery(ptr: PostgresSQLQuery | null): void {
  dropPostgresSQLQuery(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_Process(ptr: Process | null): void {
  dropProcess(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_ServePlugins(ptr: ServePlugins | null): void {
  dropServePlugins(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_StaticPipeWriterStateBoxU8s(ptr: Pinned<State> | null): void {
  dropStaticPipeWriterStateBoxU8s(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_StaticRoute(ptr: Pinned<StaticRoute> | null): void {
  dropStaticRoute(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_WebcoreTypesBlob(ptr: Blob | null): void {
  dropWebcoreTypesBlob(ptr!);
}

/** Drop a heap allocation previously produced by `alloc` / `leak`. */
export function destroy_WebcoreTypesStoreStore(ptr: Pinned<Store> | null): void {
  dropWebcoreTypesStoreStore(ptr!);
}

/**
 * Heap-allocate `value` and return a `NonNull<T>`. Convenience for struct
 * fields typed `NonNull<T>` (per `docs/LIFETIMES.tsv` BACKREF/INTRUSIVE).
 */
export function allocNn_BundleJs(value: Pinned<BundleJs>): Pinned<BundleJs> {
  "use inline";
  return value;
}

/**
 * Heap-allocate `value` and return a `NonNull<T>`. Convenience for struct
 * fields typed `NonNull<T>` (per `docs/LIFETIMES.tsv` BACKREF/INTRUSIVE).
 */
export function allocNn<T_>(value: T_): T_ {
  return value;
}

export const enum Unit {
  None,
  Files,
  Bytes,
}

/** The root, and the children that `bun install` gives it. */
export const enum NodeId {
  Root,
  Downloads,
  Install,
  Scripts,
}

export function rawSliceLen<U extends SliceOf<number>>(self: U): usize {
  return self.length;
}

export function rawSliceIsEmpty(self: Bytes): boolean {
  return self.length === 0;
}

export function rawSliceFrom<U>(s: U): U {
  return s;
}

export const PANICKING: Bytes = repeated(0, 1);

export function isPanicking(): boolean {
  return PANICKING[0] > 0;
}

/** This platform's named signals and their numbers; `SignalCode` holds any number. */
export const enum SignalCode {
  SIGHUP = 1,
  SIGINT,
  SIGQUIT,
  SIGILL,
  SIGTRAP,
  SIGABRT,
  SIGBUS,
  SIGFPE,
  SIGKILL,
  SIGUSR1,
  SIGSEGV,
  SIGUSR2,
  SIGPIPE,
  SIGALRM,
  SIGTERM,
  SIGSTKFLT,
  SIGCHLD,
  SIGCONT,
  SIGSTOP,
  SIGTSTP,
  SIGTTIN,
  SIGTTOU,
  SIGURG,
  SIGXCPU,
  SIGXFSZ,
  SIGVTALRM,
  SIGPROF,
  SIGWINCH,
  SIGIO,
  SIGPWR,
  SIGSYS,
}

export const SIGNAL_CODE_DEFAULT: SignalCode = SignalCode.SIGTERM;

/** Every variant, in table order. */
const SIGNAL_CODE_ALL: Lasting<SignalCode[]> = [
  SignalCode.SIGHUP,
  SignalCode.SIGINT,
  SignalCode.SIGQUIT,
  SignalCode.SIGILL,
  SignalCode.SIGTRAP,
  SignalCode.SIGABRT,
  SignalCode.SIGBUS,
  SignalCode.SIGFPE,
  SignalCode.SIGKILL,
  SignalCode.SIGUSR1,
  SignalCode.SIGSEGV,
  SignalCode.SIGUSR2,
  SignalCode.SIGPIPE,
  SignalCode.SIGALRM,
  SignalCode.SIGTERM,
  SignalCode.SIGSTKFLT,
  SignalCode.SIGCHLD,
  SignalCode.SIGCONT,
  SignalCode.SIGSTOP,
  SignalCode.SIGTSTP,
  SignalCode.SIGTTIN,
  SignalCode.SIGTTOU,
  SignalCode.SIGURG,
  SignalCode.SIGXCPU,
  SignalCode.SIGXFSZ,
  SignalCode.SIGVTALRM,
  SignalCode.SIGPROF,
  SignalCode.SIGWINCH,
  SignalCode.SIGIO,
  SignalCode.SIGPWR,
  SignalCode.SIGSYS,
];

/** Signal name — every variant is named (enum is exhaustive). */
export function signalCodeName(self: SignalCode): string {
  switch (self) {
    case SignalCode.SIGHUP:
      return "SIGHUP";
    case SignalCode.SIGINT:
      return "SIGINT";
    case SignalCode.SIGQUIT:
      return "SIGQUIT";
    case SignalCode.SIGILL:
      return "SIGILL";
    case SignalCode.SIGTRAP:
      return "SIGTRAP";
    case SignalCode.SIGABRT:
      return "SIGABRT";
    case SignalCode.SIGBUS:
      return "SIGBUS";
    case SignalCode.SIGFPE:
      return "SIGFPE";
    case SignalCode.SIGKILL:
      return "SIGKILL";
    case SignalCode.SIGUSR1:
      return "SIGUSR1";
    case SignalCode.SIGSEGV:
      return "SIGSEGV";
    case SignalCode.SIGUSR2:
      return "SIGUSR2";
    case SignalCode.SIGPIPE:
      return "SIGPIPE";
    case SignalCode.SIGALRM:
      return "SIGALRM";
    case SignalCode.SIGTERM:
      return "SIGTERM";
    case SignalCode.SIGSTKFLT:
      return "SIGSTKFLT";
    case SignalCode.SIGCHLD:
      return "SIGCHLD";
    case SignalCode.SIGCONT:
      return "SIGCONT";
    case SignalCode.SIGSTOP:
      return "SIGSTOP";
    case SignalCode.SIGTSTP:
      return "SIGTSTP";
    case SignalCode.SIGTTIN:
      return "SIGTTIN";
    case SignalCode.SIGTTOU:
      return "SIGTTOU";
    case SignalCode.SIGURG:
      return "SIGURG";
    case SignalCode.SIGXCPU:
      return "SIGXCPU";
    case SignalCode.SIGXFSZ:
      return "SIGXFSZ";
    case SignalCode.SIGVTALRM:
      return "SIGVTALRM";
    case SignalCode.SIGPROF:
      return "SIGPROF";
    case SignalCode.SIGWINCH:
      return "SIGWINCH";
    case SignalCode.SIGIO:
      return "SIGIO";
    case SignalCode.SIGPWR:
      return "SIGPWR";
    default:
      return "SIGSYS";
  }
}

/** From https://github.com/fish-shell/fish-shell/blob/00ffc397b493f67e28f18640d3de808af29b1434/fish-rust/src/signal.rs#L420 */
export function signalCodeDescription(self: SignalCode): string {
  switch (self) {
    case SignalCode.SIGHUP:
      return "Terminal hung up";
    case SignalCode.SIGINT:
    case SignalCode.SIGQUIT:
      return "Quit request";
    case SignalCode.SIGILL:
      return "Illegal instruction";
    case SignalCode.SIGTRAP:
      return "Trace or breakpoint trap";
    case SignalCode.SIGABRT:
      return "Abort";
    case SignalCode.SIGBUS:
      return "Misaligned address error";
    case SignalCode.SIGFPE:
      return "Floating point exception";
    case SignalCode.SIGKILL:
      return "Forced quit";
    case SignalCode.SIGUSR1:
      return "User defined signal 1";
    case SignalCode.SIGSEGV:
      return "Address boundary error";
    case SignalCode.SIGUSR2:
      return "User defined signal 2";
    case SignalCode.SIGPIPE:
      return "Broken pipe";
    case SignalCode.SIGALRM:
      return "Timer expired";
    case SignalCode.SIGTERM:
      return "Polite quit request";
    case SignalCode.SIGSTKFLT:
      return "Stack fault";
    case SignalCode.SIGCHLD:
      return "Child process status changed";
    case SignalCode.SIGCONT:
      return "Continue previously stopped process";
    case SignalCode.SIGSTOP:
      return "Forced stop";
    case SignalCode.SIGTSTP:
      return "Stop request from job control (^Z)";
    case SignalCode.SIGTTIN:
      return "Stop from terminal input";
    case SignalCode.SIGTTOU:
      return "Stop from terminal output";
    case SignalCode.SIGURG:
      return "Urgent socket condition";
    case SignalCode.SIGXCPU:
      return "CPU time limit exceeded";
    case SignalCode.SIGXFSZ:
      return "File size limit exceeded";
    case SignalCode.SIGVTALRM:
      return "Virtual timer expired";
    case SignalCode.SIGPROF:
      return "Profiling timer expired";
    case SignalCode.SIGWINCH:
      return "Window size change";
    case SignalCode.SIGIO:
      return "I/O on asynchronous file descriptor is possible";
    case SignalCode.SIGPWR:
      return "Power failure";
    default:
      return "Bad system call";
  }
}

/**
 * Name-bytes → variant.
 * 31-arm match; the optimizer turns it into a small string switch.
 */
export function signalCodeFromName(s: Bytes): SignalCode | null {
  if (isText(s, "SIGHUP")) return SignalCode.SIGHUP;
  if (isText(s, "SIGINT")) return SignalCode.SIGINT;
  if (isText(s, "SIGQUIT")) return SignalCode.SIGQUIT;
  if (isText(s, "SIGILL")) return SignalCode.SIGILL;
  if (isText(s, "SIGTRAP")) return SignalCode.SIGTRAP;
  if (isText(s, "SIGABRT")) return SignalCode.SIGABRT;
  if (isText(s, "SIGBUS")) return SignalCode.SIGBUS;
  if (isText(s, "SIGFPE")) return SignalCode.SIGFPE;
  if (isText(s, "SIGKILL")) return SignalCode.SIGKILL;
  if (isText(s, "SIGUSR1")) return SignalCode.SIGUSR1;
  if (isText(s, "SIGSEGV")) return SignalCode.SIGSEGV;
  if (isText(s, "SIGUSR2")) return SignalCode.SIGUSR2;
  if (isText(s, "SIGPIPE")) return SignalCode.SIGPIPE;
  if (isText(s, "SIGALRM")) return SignalCode.SIGALRM;
  if (isText(s, "SIGTERM")) return SignalCode.SIGTERM;
  if (isText(s, "SIGSTKFLT")) return SignalCode.SIGSTKFLT;
  if (isText(s, "SIGCHLD")) return SignalCode.SIGCHLD;
  if (isText(s, "SIGCONT")) return SignalCode.SIGCONT;
  if (isText(s, "SIGSTOP")) return SignalCode.SIGSTOP;
  if (isText(s, "SIGTSTP")) return SignalCode.SIGTSTP;
  if (isText(s, "SIGTTIN")) return SignalCode.SIGTTIN;
  if (isText(s, "SIGTTOU")) return SignalCode.SIGTTOU;
  if (isText(s, "SIGURG")) return SignalCode.SIGURG;
  if (isText(s, "SIGXCPU")) return SignalCode.SIGXCPU;
  if (isText(s, "SIGXFSZ")) return SignalCode.SIGXFSZ;
  if (isText(s, "SIGVTALRM")) return SignalCode.SIGVTALRM;
  if (isText(s, "SIGPROF")) return SignalCode.SIGPROF;
  if (isText(s, "SIGWINCH")) return SignalCode.SIGWINCH;
  if (isText(s, "SIGIO")) return SignalCode.SIGIO;
  if (isText(s, "SIGPWR")) return SignalCode.SIGPWR;
  if (isText(s, "SIGSYS")) return SignalCode.SIGSYS;
  return null;
}

/** `null` when this platform has no name for `n` (Linux real-time signals, macOS SIGEMT, 0). */
export function signalCodeFromNumber(n: i32): SignalCode | null {
  "use inline";
  let found: SignalCode | null = null;
  for (const item of SIGNAL_CODE_ALL) {
    if (item === n) {
      found = item;
      break;
    }
  }
  return found;
}

export const ABORT_SIGNAL: Lasting<usize[]> = only<usize>(0);

export const BINLINKS = new Atomic(u64(0));

export const BUNFIG: Lasting<usize[]> = only<usize>(0);

export const BUN_STDERR: Lasting<usize[]> = only<usize>(0);

export const BUN_STDIN: Lasting<usize[]> = only<usize>(0);

export const BUN_STDOUT: Lasting<usize[]> = only<usize>(0);

export const DEBUGGER: Lasting<usize[]> = only<usize>(0);

export const DEFINE: Lasting<usize[]> = only<usize>(0);

export const DEV_SERVER: Lasting<usize[]> = only<usize>(0);

export const DOTENV: Lasting<usize[]> = only<usize>(0);

export const EXITED: Lasting<usize[]> = only<usize>(0);

export const EXTERNAL: Lasting<usize[]> = only<usize>(0);

export const EXTRACTED_PACKAGES: Lasting<usize[]> = only<usize>(0);

export const JSC: Lasting<usize[]> = only<usize>(0);

export const SHELL: Lasting<usize[]> = only<usize>(0);

export const FETCH: Lasting<usize[]> = only<usize>(0);

export const GIT_DEPENDENCIES: Lasting<usize[]> = only<usize>(0);

export const HOISTED_BUN_INSTALL: Lasting<usize[]> = only<usize>(0);

export const HTML_REWRITER: Lasting<usize[]> = only<usize>(0);

export const HTTPS_SERVER: Lasting<usize[]> = only<usize>(0);

export const HTTP_CLIENT_PROXY: Lasting<usize[]> = only<usize>(0);

export const HTTP_SERVER: Lasting<usize[]> = only<usize>(0);

export const ISOLATED_BUN_INSTALL: Lasting<usize[]> = only<usize>(0);

export const LIFECYCLE_SCRIPTS: Lasting<usize[]> = only<usize>(0);

export const LOADERS: Lasting<usize[]> = only<usize>(0);

export const LOCKFILE_MIGRATION_FROM_PACKAGE_LOCK: Lasting<usize[]> = only<usize>(0);

export const MACROS: Lasting<usize[]> = only<usize>(0);

export const NO_AVX: Lasting<usize[]> = only<usize>(0);

export const NO_AVX2: Lasting<usize[]> = only<usize>(0);

export const PNPM_MIGRATION: Lasting<usize[]> = only<usize>(0);

export const SPAWN: Lasting<usize[]> = only<usize>(0);

export const STANDALONE_EXECUTABLE: Lasting<usize[]> = only<usize>(0);

export const STANDALONE_SHELL: Lasting<usize[]> = only<usize>(0);

export const TCP_SERVER: Lasting<usize[]> = only<usize>(0);

export const TEXT_LOCKFILE: Lasting<usize[]> = only<usize>(0);

export const TLS_SERVER: Lasting<usize[]> = only<usize>(0);

export const TODO_PANIC: Lasting<usize[]> = only<usize>(0);

export const TRANSPILER_CACHE: Lasting<usize[]> = only<usize>(0);

export const TSCONFIG: Lasting<usize[]> = only<usize>(0);

export const TSCONFIG_PATHS: Lasting<usize[]> = only<usize>(0);

export const VALKEY: Lasting<usize[]> = only<usize>(0);

export const VIRTUAL_MODULES: Lasting<usize[]> = only<usize>(0);

export const WEBSOCKET: Lasting<usize[]> = only<usize>(0);

export const WORKERS_SPAWNED: Lasting<usize[]> = only<usize>(0);

export const WORKERS_TERMINATED: Lasting<usize[]> = only<usize>(0);

export const XML_PARSE: Lasting<usize[]> = only<usize>(0);

export const YAML_PARSE: Lasting<usize[]> = only<usize>(0);

export const YARN_MIGRATION: Lasting<usize[]> = only<usize>(0);

/** dotenv crate calls `Features.dotenvInc()`. */
export function dotenvInc(): void {
  "use inline";
  let was: usize = DOTENV[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(DOTENV, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
}

/** install crate calls `Features.binlinksInc()`. */
export function binlinksInc(): void {
  "use inline";
  int(addToWord(BINLINKS, u64(1)) & 281474976710655n);
}

/** install crate calls `Features.extractedPackagesInc()`. */
export function extractedPackagesInc(): void {
  "use inline";
  let was: usize = EXTRACTED_PACKAGES[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(EXTRACTED_PACKAGES, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
}

/** yaml crate calls `Features.yamlParseInc()`. */
export function yamlParseInc(): void {
  "use inline";
  let was: usize = YAML_PARSE[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(YAML_PARSE, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
}

/**
 * Bumped by the `Bun.XML` API and `.xml` imports (not by internal users
 * of the parser, such as the S3 client).
 */
export function xmlParseInc(): void {
  "use inline";
  let was: usize = XML_PARSE[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(XML_PARSE, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
}

export function jsErrorFrom(): JsError {
  return JsError.OutOfMemory;
}

/** install/yarn crate calls `Features.yarnMigrationInc(1)`. */
export function yarnMigrationInc(n: usize): void {
  "use inline";
  let was: usize = YARN_MIGRATION[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(YARN_MIGRATION, 0, was, was + n);
    isDone = old === was;
    was = old;
  }
}

/** install/pnpm crate calls `Features.pnpmMigrationInc(1)`. */
export function pnpmMigrationInc(n: usize): void {
  "use inline";
  let was: usize = PNPM_MIGRATION[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(PNPM_MIGRATION, 0, was, was + n);
    isDone = old === was;
    was = old;
  }
}

/** install crate calls `Features.textLockfileInc()`. */
export function textLockfileInc(): void {
  "use inline";
  let was: usize = TEXT_LOCKFILE[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(TEXT_LOCKFILE, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
}

/** install/migration crate calls `Features.lockfileMigrationFromPackageLockInc()`. */
export function lockfileMigrationFromPackageLockInc(): void {
  "use inline";
  let was: usize = LOCKFILE_MIGRATION_FROM_PACKAGE_LOCK[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(LOCKFILE_MIGRATION_FROM_PACKAGE_LOCK, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
}

const RESOLVE_BREAKPOINTS: Lasting<(Pinned<Vec<Bytes>> | null)[]> = only<Pinned<Vec<Bytes>> | null>(newOnce<Pinned<Vec<Bytes>>>());

/**
 * Called once during argument parsing. `list` entries are
 * process-lifetime argv slices.
 */
export function setResolveBreakpoints(list: Pinned<Vec<Bytes>>): void {
  "use inline";
  makeOnce(RESOLVE_BREAKPOINTS, 0, (): Pinned<Vec<Bytes>> | null => list);
}

/**
 * Does not have the canary tag, because it is exposed in `Bun.version`
 * "1.0.0" or "1.0.0-debug"
 */
export const package_json_version: string = "1.4.6";

/**
 * `package_json_version` with a trailing `\n` baked in, so
 * `printVersionAndExit` is a single `writeAll` (one syscall).
 */
export const package_json_version_nl: string = "1.4.6\n";

/**
 * This is used for `bun` without any arguments, it `package_json_version` but with canary if it is a canary build.
 * like "1.0.0-canary.12"
 */
export const package_json_version_with_canary: string = "1.4.6-canary.1";

/** The version and a short hash in parenthesis. */
export const package_json_version_with_sha: string = "1.4.6-canary.1 (626d01310)";

/**
 * What is printed by `bun --revision`
 * "1.0.0+abcdefghi" or "1.0.0-canary.12+abcdefghi"
 */
export const package_json_version_with_revision: string = "1.4.6-canary.1+626d01310";

export const os_name: string = operatingSystemNameString(OS);

export const unhandled_error_bun_version_string: string = isArm64()
  ? "Bun v1.4.6-canary.1+626d01310 (Linux arm64)"
  : "Bun v1.4.6-canary.1+626d01310 (Linux x64)";

export const arch_name: string = isArm64() ? "arm64" : "x64";

const ON_EXIT_CALLBACKS: Pinned<Vec<() => void>> = pinned(newMutex_VecFn(pinned(new Vec<() => void>())));

function Bun__atexit(function_: () => void): void {
  "use inline";
  const cbs = mutexLock<Pinned<Vec<() => void>>>(ON_EXIT_CALLBACKS);
  if (!cbs.all().some(x => x === function_)) cbs.push(function_);
}

export function addExitCallback(function_: () => void): void {
  "use inline";
  Bun__atexit(function_);
}

/**
 * Callbacks `Bun__onExit` runs BEFORE `runExitCallbacks()`. FSEvents must
 * close-and-wait ahead of the generic exit-callback list; that crate sits
 * above us, so it pushes its callback
 * here at first-loop creation (data moved down — same `Vec<ExitFn>` shape as
 * `ON_EXIT_CALLBACKS`, no fn-ptr type-erase).
 */
export const PRE_EXIT_CALLBACKS: Pinned<Vec<() => void>> = pinned(newMutex_VecFn(pinned(new Vec<() => void>())));

export function runExitCallbacks(): void {
  "use inline";
  // Drain under lock, run outside it (callbacks may call `Bun__atexit`).
  const cbs = pinned(mutexLock(ON_EXIT_CALLBACKS).taken());
  for (const callback of cbs.all()) callback();
}

export function raiseIgnoringPanicHandler(sig: SignalCode): never {
  "use inline";
  raiseIgnoringPanicHandlerRaw(sig);
}

export function crash(): never {
  "use cold";
  exit(1);
}

export const user_agent: string = "Bun/1.4.6";

export function isCaStoreFlag(arg: Bytes): boolean {
  return CA_STORE_FLAG_TABLE.some(x => isSame(x, arg));
}

/** Index into `CA_STORE_FLAGS`, or its length. `Relaxed` is enough: it is written while the arguments are parsed, before there is another thread. */
const PASSED_CA_STORE_FLAG: Bytes = repeated(3, 1);

/** The one of `CA_STORE_FLAGS` that was passed, to pass on to a `bun` that this process spawns. */
export function caStoreFlag(): Bytes | null {
  "use inline";
  const index = PASSED_CA_STORE_FLAG[0];
  return index < 3 ? zStrFromCstr(CA_STORE_FLAG_TABLE[index]) : null;
}

/**
 * `bun.JSError` — the canonical JS error union. Tier-0 so every layer of
 * the runtime can name it directly; `bun_jsc` re-exports
 * it as `JsError` and `bun_event_loop` exposes it (tier-0) for
 * historical call sites.
 */
export const enum JsError {
  /**
   * A JavaScript exception is pending in the VM's exception scope: unwind to the native/JS boundary.
   * (Beneath script, the VM's TerminationException is carried this way too — JSC unwinds it.)
   */
  Thrown,
  /** Allocation failure; caller must throw an `OutOfMemoryError`. */
  OutOfMemory,
  /**
   * The VM has been terminated (a worker's `terminate()` / `process.exit()`), and its
   * TerminationException was taken where it unwound past the outermost script frame: nothing is
   * pending. Stand down — no more script runs on this VM.
   */
  Terminated,
}

/** Handles `CA_STORE_FLAGS`. Exits with an error if more than one is passed. */
export function setCaStoreFromFlags(hasFlag: (a: Bytes) => boolean): void {
  const passed = hasFlag(CA_STORE_FLAGS[0]);
  const passed2 = hasFlag(CA_STORE_FLAGS[1]);
  const passed3 = hasFlag(CA_STORE_FLAGS[2]);
  let count = 0;
  for (const item of [passed, passed2, passed3] as const) {
    if (!item) continue;
    count++;
  }
  if (count > 1) {
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: choose exactly one of --use-system-ca, --use-openssl-ca, or --use-bundled-ca\n`,
    );
    exit(1);
  }
  const all: Lasting<boolean[]> = [passed, passed2, passed3];
  const index = positionFrom(0, 3, i => all[i]);
  const given = (index ?? 3) & 255;
  PASSED_CA_STORE_FLAG[0] = given;
}

/**
 * Write `parts` consecutively
 * into `dest` and return the written prefix as a mutable slice. Panics if
 * `sum(parts.len()) > dest.len()`.
 */
export function concatInto(dest: Bytes, parts: Lasting<Bytes[]>): Bytes {
  "use inline";
  let off: usize = 0;
  for (const p of parts) {
    dest.set(p, off);
    off += p.length;
  }
  return dest.subarray(0, off);
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom<T_>(r: T_): T_ {
  return r;
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom_AutoBitSetAllocError(r: AutoBitSet): AutoBitSet {
  "use inline";
  const v = copyAutoBitSet(r);
  return copyAutoBitSet(v);
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom_IntermediateOutputBundlerErrorError(r: IntermediateOutput | ThrownBundlerErrorError): IntermediateOutput {
  "use inline";
  if (!(r instanceof ThrownBundlerErrorError)) return r;
  unreachable();
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
function handleOom_PackagePackageU64AllocError(r: Pinned<Package<u64>>): Pinned<Package<u64>> {
  "use inline";
  const v = pinned(r.copy());
  return v.copy();
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom_PathBundlerErrorError(r: Pinned<Path> | ThrownBundlerErrorError): Pinned<Path> {
  "use inline";
  if (!(r instanceof ThrownBundlerErrorError)) return r.copy();
  unreachable();
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom_RefPtrWebcoreTypesStoreStoreRuntimeErrorError(
  r: Pinned<RefPtr<Pinned<Store>>> | ThrownRuntimeErrorError,
): Pinned<RefPtr<Pinned<Store>>> {
  "use inline";
  let rLives = true;
  try {
    if (!(r instanceof ThrownRuntimeErrorError)) {
      rLives = false;
      return r;
    }
    unreachable();
  } finally {
    if (rLives) {
      if (!(r instanceof ThrownRuntimeErrorError)) r.drop(Store);
    }
  }
  unreachable();
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom_U8sResolverErrorError(r: Bytes | ThrownResolverErrorError): Bytes {
  "use inline";
  if (!(r instanceof ThrownResolverErrorError)) return r;
  unreachable();
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom2(r: true): void {
  "use inline";
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom_UnitBundlerErrorError(r: true | ThrownBundlerErrorError): void {
  "use inline";
  if (!(r instanceof ThrownBundlerErrorError)) return;
  unreachable();
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom_UnitJsPrinterErrorError(r: true | ThrownJsPrinterErrorError): void {
  "use inline";
  if (!(r instanceof ThrownJsPrinterErrorError)) return;
  unreachable();
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom_UnitRuntimeErrorError(r: true | ThrownRuntimeErrorError): void {
  "use inline";
  if (!(r instanceof ThrownRuntimeErrorError)) return;
  unreachable();
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom_VecU16ToUTF16Error(r: Pinned<Vec<u16>> | ThrownToUTF16Error): Vec<u16> {
  "use inline";
  if (!(r instanceof ThrownToUTF16Error)) return r.moved();
  unreachable();
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom_VecU32AllocError(r: Pinned<Vec<u32>>): Vec<u32> {
  return r.moved();
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom_VecU8RuntimeErrorError(r: Pinned<Buf> | ThrownRuntimeErrorError): Buf {
  "use inline";
  if (!(r instanceof ThrownRuntimeErrorError)) return r.moved();
  unreachable();
}

/**
 * Unwrap a `Result`, calling `outOfMemory()` on **any** `Err`. The
 * `AllocError`-only version lives in `handleOom` (that
 * crate sits *above* `bun_core` in the dep graph).
 */
export function handleOom_WebcoreTypesBlobRuntimeErrorError(r: Blob | ThrownRuntimeErrorError): Blob {
  "use inline";
  let rLives = true;
  try {
    if (!(r instanceof ThrownRuntimeErrorError)) {
      rLives = false;
      return r;
    }
    unreachable();
  } finally {
    if (rLives) {
      if (!(r instanceof ThrownRuntimeErrorError)) dropWebcoreTypesBlob(r);
    }
  }
  unreachable();
}

export function resultUnwrapOrOom<T_>(self: T_): T_ {
  return handleOom<T_>(self);
}

export function resultUnwrapOrOom_PackagePackageU64AllocError(self: Pinned<Package<u64>>): Pinned<Package<u64>> {
  return handleOom_PackagePackageU64AllocError(self);
}

export function resultUnwrapOrOom_UnitAllocError(self: true): void {
  handleOom2(true);
}

export function resultUnwrapOrOom_VecU16ToUTF16Error(self: Pinned<Vec<u16>> | ThrownToUTF16Error): Vec<u16> {
  return handleOom_VecU16ToUTF16Error(self);
}

/**
 * Process start time in nanoseconds. Written once during single-threaded
 * startup (`main`/`Cli.start`) and read freely thereafter.
 */
const START_TIME: Lasting<(Wide | null)[]> = only<Wide | null>(newOnce<Wide>());

export function startTime(): Wide {
  "use inline";
  const isSet = START_TIME[0] !== null;
  catchUp();
  return isSet ? START_TIME[0]! : new Wide(0n, 0n);
}

export function setStartTime(ns: Wide): void {
  "use inline";
  let result: true | ThrownI128;
  let isSet = false;
  const turn = beginOnce(addressOfElement(START_TIME, 0));
  try {
    if (START_TIME[0] === null) {
      START_TIME[0] = ns;
      isSet = true;
    }
  } finally {
    endOnce(turn);
  }
  result = isSet || new ThrownI128(ns);
}

export const USE_MIMALLOC: boolean = true;

/**
 * `bun.linuxKernelVersion()`. Lives in T1 because `bun_sys` calls it from feature probes (copy_file_range,
 * ioctl_ficlone, RWF_NONBLOCK) and cannot depend on `bun_analytics`. Parses
 * `uname(2).release` major.minor.patch directly; the full Semver parse with
 * pre/build tags stays in `bun_analytics`.
 */
export function linuxKernelVersion(): Version {
  // Packed u32: u32::MAX = uninit, otherwise (major<<20)|(minor<<10)|patch.
  // (Using MAX, not 0, as the sentinel so a parse that yields {0,0,0} caches
  // as 0 and round-trips to {0,0,0} on every call — the previous 0-sentinel
  // stored 1 in that case, returning {0,0,1} on subsequent calls.)
  const packed = CACHE[0];
  if (packed !== 0xffffffff) return new Version((packed >>> 20) & 0x3ff, (packed >>> 10) & 0x3ff, packed & 0x3ff);
  const uts = pinned(uname());
  const release = cFieldBytes(uts.release);
  const v = Version.parseDotted(release);
  // Cache; clamp components to 10 bits (kernel versions fit comfortably).
  const p = ((v.major & 0x3ff) << 20) | ((v.minor & 0x3ff) << 10) | (v.patch & 0x3ff);
  CACHE[0] = p;
  return v;
}

class ThrownI128 implements Value {
  constructor(readonly error: Wide) {}
}

export class ThrownJsError {
  constructor(readonly error: JsError) {}
}
