//! This is the shared global state for a single JS instance execution.
//!
//! Today, Bun is one VM per thread, so the name "VirtualMachine" sort of makes
//! sense. If that changes, this should be renamed `ScriptExecutionContext`.

use core::cell::{Cell, OnceCell};
use core::ffi::{c_int, c_void};
use core::ptr::NonNull;

use bun_bundler::Transpiler;
use bun_core::scoped::{ScopedCell as _, ScopedFlag as _, SetForScope};
use bun_io as Async;
use bun_resolver::node_error::NodeError;
use bun_uws as uws;

use crate::bun_string_jsc;
use crate::counters::Counters;
use crate::event_loop::EventLoop;
use crate::module_loader::{self as ModuleLoader, FetchFlags};
use crate::node_timing::{Milestone, NodeTiming};
use crate::rare_data::RareData;
use crate::runtime_transpiler_cache::RuntimeTranspilerCache;
use crate::saved_source_map::{PositionSpace, SavedSourceMap, ShownSource, SourceMapsSupport};
use crate::{
    self as jsc, Exception, JSGlobalObject, JSInternalPromise, JSValue, JsCell, JsResult,
    ResolvedSource, VM, ZigException,
};

pub use crate::process_auto_killer as ProcessAutoKiller;

// ──────────────────────────────────────────────────────────────────────────
// Exported globals
// ──────────────────────────────────────────────────────────────────────────

// `AtomicBool`/`AtomicI32`/`AtomicUsize` have the same size/alignment as the
// underlying scalar, so the `#[no_mangle]` symbol layout is unchanged for the
// C++ side; Rust gets race-free reads.
#[unsafe(no_mangle)]
static has_bun_garbage_collector_flag_enabled: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);
#[unsafe(no_mangle)]
pub static isBunTest: core::sync::atomic::AtomicBool = core::sync::atomic::AtomicBool::new(false);
#[unsafe(no_mangle)]
pub(crate) static Bun__defaultRemainingRunsUntilSkipReleaseAccess: core::sync::atomic::AtomicI32 =
    core::sync::atomic::AtomicI32::new(10);

// TODO: evaluate if this has any measurable performance impact.
pub(crate) static SYNTHETIC_ALLOCATION_LIMIT: core::sync::atomic::AtomicUsize =
    core::sync::atomic::AtomicUsize::new(u32::MAX as usize);
#[inline]
pub fn synthetic_allocation_limit() -> usize {
    SYNTHETIC_ALLOCATION_LIMIT.load(core::sync::atomic::Ordering::Relaxed)
}
// `string_allocation_limit` lives in `bun_core` (read by `String::max_length`
// without an upward dep on this crate) and is C-exported there as
// `Bun__stringSyntheticAllocationLimit`.
pub use bun_core::STRING_ALLOCATION_LIMIT;

// ──────────────────────────────────────────────────────────────────────────
// Type aliases
// ──────────────────────────────────────────────────────────────────────────

pub(crate) type OnUnhandledRejection = fn(&VirtualMachine, &JSGlobalObject, JSValue);
pub(crate) type MacroMap = bun_collections::ArrayHashMap<i32, crate::Strong>;
pub type ExceptionList = Vec<crate::exception_list::JsException>;

/// Error for bytes that aren't interned yet and are longer than [`bun_core::String::max_length`].
#[derive(Debug)]
pub struct StringTooLong;

// ──────────────────────────────────────────────────────────────────────────
// VirtualMachine struct (file-level @This())
// ──────────────────────────────────────────────────────────────────────────

#[derive(Default)]
pub struct EntryPointResult {
    pub value: JsCell<crate::strong::Optional>, // jsc.Strong.Optional
    pub cjs_set_value: Cell<bool>,
    /// True when the entry module evaluated as CommonJS: Node reports a CJS
    /// entry's top-level throw with origin `uncaughtException` but an ESM
    /// entry rejection with `unhandledRejection`; the run command consults this.
    pub evaluated_as_cjs: Cell<bool>,
    pub is_running_as_cjs: Cell<bool>,
    /// What the CommonJS entry point threw, while a handler has it. The caller's frame keeps it alive.
    pub throw_being_reported: Cell<Option<JSValue>>,
    /// Whether a handler took that throw, until the promise of the entry point rejects with it.
    pub throw_was_handled: Cell<Option<bool>>,
}

/// Downstream-compat alias: lib.rs previously exposed `virtual_machine::InitOptions`.
/// Carries the cross-tier subset of `Options` that [`init`] and
/// `RuntimeHooks::init_runtime_state` need. `transform_options`/`debugger`
/// live in `bun_options_types` (already a dep of `bun_jsc`), so they thread
/// through here instead of being dropped at the CLI call-site.
pub struct InitOptions {
    /// The CLI's `api.TransformOptions`, for `Transpiler::init`.
    pub transform_options: bun_options_types::schema::api::TransformOptions,
    /// Consumed by `RuntimeHooks::init_runtime_state` → `configureDebugger`.
    pub debugger: bun_options_types::context::Debugger,
    /// Used instead of `bun_dotenv::instance()`. Outlives the VM.
    pub env_loader: Option<NonNull<bun_dotenv::Loader>>,
    pub graph: Option<&'static dyn bun_resolver::StandaloneModuleGraph>,
    /// `--install=...`; the resolver needs it before `configure_linker()` caches package.json.
    pub global_cache: bun_options_types::global_cache::GlobalCache,
    pub smol: bool,
    pub eval_mode: bool,
    pub is_main_thread: bool,
    /// The arguments of the program.
    pub argv: &'static [Box<[u8]>],
    /// Forwarded to `Zig__GlobalObject__create` so the C++ ZigGlobalObject is
    /// created with its `WebCore::Worker*` already wired. `null` for the
    /// main-thread / bake paths.
    pub worker_ptr: *mut c_void,
    /// Debugger script-execution-context id. Main thread = 1, workers receive
    /// `WebWorker::execution_context_id`; `None` lets [`init`] derive it from
    /// `is_main_thread` (matches the previous behaviour for non-worker init).
    pub context_id: Option<i32>,
    /// Forwarded as `mini_mode` to `Zig__GlobalObject__create`. For the
    /// main-thread path this is `smol`; for workers it is `WebWorker::mini`.
    pub mini_mode: bool,
    /// A worker of `node:worker_threads` keeps the clock of its parent.
    pub node_worker_timing: Option<NodeWorkerTiming>,
}

#[derive(Clone)]
pub struct NodeWorkerTiming {
    pub(crate) origin_timer: std::time::Instant,
    pub(crate) origin_timestamp: u64,
    pub(crate) utilization: std::sync::Arc<crate::node_timing::LoopUtilization>,
}

impl Default for InitOptions {
    fn default() -> Self {
        Self {
            transform_options: Default::default(),
            debugger: Default::default(),
            env_loader: None,
            graph: None,
            global_cache: bun_options_types::global_cache::GlobalCache::disable,
            smol: false,
            eval_mode: false,
            is_main_thread: false,
            argv: &[],
            worker_ptr: core::ptr::null_mut(),
            context_id: None,
            mini_mode: false,
            node_worker_timing: None,
        }
    }
}

/// What the VM runs as the program.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum MainEntryPoint {
    /// The user's file, through the `bun:main` wrapper.
    File,
    Compiled,
    /// A file that is not compiled into an executable that runs only what is. The loader gets its path and answers for it.
    OutsideExecutable,
    /// `bun ./index.html`: `src/js/internal/html.ts` serves the pages.
    Html,
    /// `bun bake`: `src/js/internal/bake.ts` serves the app in the working directory. There is no
    /// entry module, so `main` is `None`.
    Bake,
    /// `bun inspect`: `src/js/internal/debugger/inspect.ts`, the command-line debugger of Node.js.
    NodeInspect,
    /// `src/js/internal/worker/entry.ts` runs the script of a node:worker_threads Worker.
    NodeWorker,
    /// `node` without a file to run: `src/js/internal/process/execution.ts`.
    Node(NodeMain),
}

/// Mirrors `NodeMain` in `src/js/internal/process/execution.ts`.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum NodeMain {
    Eval,
    Stdin,
    Check,
    CheckStdin,
}

/// The built-in module that `Bun__loadBuiltinEntryPoint` runs. Mirrors
/// `Bun::BuiltinEntryPoint` in `BuiltinEntryPoint.cpp`.
#[repr(u8)]
#[derive(Clone, Copy)]
pub enum BuiltinEntryPoint {
    Html = 0,
    Bake = 1,
    NodeInspect = 2,
    NodeWorker = 3,
}

/// What the engine made for a [`VirtualMachine`], null until it has. Only this module can store one.
pub struct EnginePtr<T>(Cell<*mut T>);

impl<T> EnginePtr<T> {
    pub fn get(&self) -> *mut T {
        self.0.get()
    }
}

/// Takes no argument: thousands of call sites inline the accessors that reach it.
#[cold]
#[inline(never)]
fn used_before_init() -> ! {
    panic!("VirtualMachine used before init() finished");
}

pub struct VirtualMachine {
    pub global: EnginePtr<JSGlobalObject>,
    // allocator dropped per §Allocators (global mimalloc)
    // LIFETIME-ERASED: `Transpiler<'a>` borrows `log`/`allocator`; VM is
    // self-referential and cannot carry `<'a>`, so we erase to `'static` and the
    // owner guarantees the borrowed `log` outlives the VM (see `init`).
    pub transpiler: JsCell<Transpiler<'static>>,
    /// `None` when hot reload is disabled.
    pub bun_watcher: JsCell<Option<bun_watcher::OwnedWatcher>>,
    pub(crate) console: Box<crate::console_object::ConsoleObject>,
    // BORROW_PARAM (`&'a mut bun_ast::Log` per LIFETIMES.tsv) — raw NonNull
    // used because VM is self-referential and cannot carry `<'a>`.
    pub log: Cell<Option<NonNull<bun_ast::Log>>>,
    /// Path of the entry module: the user's module that runs first. `None` when there is none, as
    /// for `bun bake`, where the program is a built-in module (`main_entry_point`). BACKREF —
    /// borrows process-argv, the resolver's
    /// process-lifetime `dirname_store`/`filename_store`, the standalone module
    /// graph, or (for workers) the owning `WebWorker.unresolved_specifier`; in
    /// every case the storage outlives this VM but is not Rust-`'static`.
    /// `RawSlice` carries the BACKREF outlives-holder invariant — read via
    /// `main()`.
    main: JsCell<Option<bun_ptr::RawSlice<u8>>>,
    pub main_entry_point: Cell<MainEntryPoint>,
    pub did_look_for_server: Cell<bool>,
    pub main_resolved_path: JsCell<bun_core::String>,
    pub main_hash: Cell<u32>,
    /// Set if code overrides Bun.main to a custom value.
    pub overridden_main: JsCell<crate::strong::Optional>,
    /// `bun bake`: the plugins of `bake.config.ts`, a JS array. The dev server loads them after the
    /// `[serve.static] plugins` of bunfig.toml.
    pub bake_config_plugins: JsCell<crate::strong::Optional>,
    /// The names of `bake_config_plugins`.
    pub bake_config_plugin_names: JsCell<Box<[Box<[u8]>]>>,
    /// `bun bake`: the next `Bun.serve()` (its own) adds the routers of a framework: the one in
    /// `bake_framework`, or the default React framework. That call clears it.
    pub bake_pages: Cell<bool>,
    /// `bun bake`: the `framework` object of a plugin in `bake.config.ts`, as for the `app` option of
    /// `Bun.serve()`. Empty for the default React framework.
    pub bake_framework: JsCell<crate::strong::Optional>,
    /// Synthetic `bun:main` wrapper source.
    pub entry_point: JsCell<bun_bundler::entry_points::ServerEntryPoint>,
    pub origin: bun_url::URL<'static>,
    /// Opaque per-VM `bun_runtime` state (boxed `timer::All` +
    /// `Body::Value::HiveAllocator` + …). Set by
    /// `RuntimeHooks::init_runtime_state` in [`init`]; reclaimed by
    /// `RuntimeHooks::deinit_runtime_state` on drop. Null when no high
    /// tier is installed (e.g. `bun_jsc` unit tests).
    ///
    /// Note: the per-VM timer state and body-value pool live inside this box —
    /// both types are owned by `bun_runtime` (forward dep). Access goes through
    /// [`RuntimeHooks::timer_insert`] / [`RuntimeHooks::body_value_hive_ref`].
    pub runtime_state: Cell<*mut c_void>,
    pub event_loop_handle: Cell<Option<&'static uws::ThreadLoop>>,
    /// Pending `unref` count drained by the event-loop thread. Atomic because
    /// `KeepAlive::unref_on_next_tick` increments it from OTHER threads.
    pub pending_unref_counter: core::sync::atomic::AtomicI32,
    pub preload: JsCell<Vec<Box<[u8]>>>,
    // Note: layering — the concrete `bun_standalone_graph::Graph` lives
    // in a higher-tier crate. The resolver already broke that cycle with the
    // `bun_resolver::StandaloneModuleGraph` trait; we hold the same trait
    // object here so `init_with_module_graph` can hand it straight to
    // `transpiler.resolver.standalone_module_graph` without a downcast.
    pub standalone_module_graph: Option<&'static dyn bun_resolver::StandaloneModuleGraph>,
    pub finds_entry_points_by_path: bool,
    pub smol: bool,
    // LAYERING: real type is `bun_runtime::dns_jsc::Order` (forward
    // dep); stored as its `u8` repr.
    pub dns_result_order: Cell<u8>,
    /// `internal/v8/coverage` has started, and has to write what it has when the VM exits.
    collects_v8_coverage: Cell<bool>,
    pub cpu_profiler_config: Cell<Option<crate::bun_cpu_profiler::CPUProfilerConfig>>,
    pub heap_profiler_config: Cell<Option<crate::bun_heap_profiler::HeapProfilerConfig>>,
    /// Set by `BUN_JSC_samplingProfilerPath` or `bun:jsc`'s `startSamplingProfiler()`.
    pub sampling_profiler_directory: Cell<Option<Box<[u8]>>>,
    pub counters: Counters,

    /// `--hot` / `--watch` mode this VM runs under.
    pub hot_reload: Cell<HotReload>,
    pub(crate) jsc_vm: EnginePtr<VM>,

    /// hide bun:wrap from stack traces
    pub(crate) hide_bun_stackframes: Cell<bool>,

    pub is_shutting_down: Cell<bool>,
    /// Set once `on_exit()` is past `RareData::cleanup_hooks`, run or not
    /// (`exit_tears_down_napi_envs`). The list is never walked again, so a hook
    /// pushed after this (a finalizer deferred from the final collection) would only leak.
    pub(crate) has_run_cleanup_hooks: Cell<bool>,
    pub is_main_thread: Cell<bool>,
    pub exit_handler: ExitHandler,

    pub(crate) default_tls_reject_unauthorized: Cell<Option<bool>>,
    // LAYERING: real type is `Option<http::HTTPVerboseLevel>` (forward dep);
    // stored as the enum's `u8` repr.
    pub(crate) default_verbose_fetch: core::cell::Cell<Option<u8>>,

    pub source_mappings: SavedSourceMap,

    pub has_loaded: Cell<bool>,
    /// The current entry load reached module evaluation: the root's graph is
    /// linked and executing (set from the moduleLoaderEvaluate hook once the
    /// root record — `Bun__VM__entryRootKey` — is Evaluating; a module some
    /// other root evaluates meanwhile, e.g. a preload's un-awaited import(),
    /// does not count). What is still pending on the entry promise after that
    /// is a top-level await.
    pub entry_evaluation_started: Cell<bool>,

    pub(crate) had_errors: Cell<bool>,

    pub macros: JsCell<MacroMap>,
    pub macro_entry_points:
        JsCell<bun_collections::ArrayHashMap<i32, Box<bun_bundler::entry_points::MacroEntryPoint>>>,
    pub macro_mode: Cell<bool>,
    /// Depth of live [`MacroModeGuard`]s on this thread. Nonzero exactly while
    /// macro JS may be executing — both calling and loading a macro
    /// (`load_macro_entry_point` runs the macro module's top-level via
    /// `wait_for_promise`) hold a guard. `enable_/disable_macro_mode` are gated
    /// on the 0↔1 transition so the guard is reentrant.
    pub(crate) macro_guard_depth: Cell<u32>,
    pub auto_killer: ProcessAutoKiller::ProcessAutoKiller,

    pub has_any_macro_remappings: Cell<bool>,
    pub(crate) is_from_devserver: bool,
    pub(crate) has_enabled_macro_mode: Cell<bool>,

    /// Used by bun:test to set global hooks for beforeAll, beforeEach, etc.
    pub is_in_preload: Cell<bool>,
    /// `Watcher::get_hash()` of the preload script currently loading.
    pub preload_hash: Cell<u32>,
    /// True if `load_preloads` kept the preload list for a reload that was deferred while it ran.
    pub preloads_kept_for_reload: Cell<bool>,
    pub has_patched_run_main: Cell<bool>,
    /// There are `module.registerHooks()` or `module.register()` hooks.
    pub has_module_hooks: Cell<bool>,
    /// An import waits for a `module.register()` hook that is known never to settle.
    pub has_abandoned_import: Cell<bool>,
    /// 'beforeExit' was emitted during a top-level await of the entry point, and the loop has been idle since.
    pub drained_before_entry_settled: Cell<bool>,

    pub transpiler_store: crate::runtime_transpiler_store::RuntimeTranspilerStore,

    #[cfg(not(windows))]
    pub(crate) after_event_loop_callback_ctx: Cell<Option<*mut c_void>>,
    #[cfg(not(windows))]
    pub(crate) after_event_loop_callback: Cell<Option<bun_io::OpaqueCallback>>,

    pub(crate) remap_stack_frames_mutex: bun_threading::Mutex,

    pub argv: &'static [Box<[u8]>],

    pub origin_timer: std::time::Instant,
    pub(crate) origin_timestamp: u64,
    pub node_timing: NodeTiming,
    /// Records of collections wait for `EventLoop::tick_immediate_tasks` to give them to `node:perf_hooks`. `GCPerformanceEntries` (C++) keeps it.
    pub(crate) gc_performance_entries_wait: Cell<bool>,
    /// For fake timers: override performance.now() with a specific value (in nanoseconds).
    pub overridden_performance_now: Cell<Option<u64>>,
    /// For fake timers: the wall-clock time (ms since the Unix epoch) that the
    /// overridden `performance.now() == 0` corresponds to, so that
    /// `performance.timeOrigin + performance.now()` tracks the fake `Date.now()`.
    pub overridden_time_origin: Cell<Option<f64>>,
    pub(crate) macro_event_loop: EventLoop,
    pub(crate) regular_event_loop: EventLoop,
    event_loop: Cell<*const EventLoop>, // BORROW_FIELD — points at sibling regular_event_loop/macro_event_loop

    /// See [`Self::ref_counted_string`]. By hash.
    ref_strings: JsCell<
        bun_collections::HashMap<u32, bun_core::WTFString, bun_collections::IdentityContext<u32>>,
    >,

    pub(crate) active_tasks: Cell<usize>,

    pub rare_data: OnceCell<Box<RareData>>,
    pub proxy_env_storage: crate::rare_data::ProxyEnvStorage,
    pending_internal_promise: JsCell<crate::strong::Optional>,
    pub pending_internal_promise_reported_at: Cell<u32>,
    pub hot_reload_deferred: Cell<bool>,
    pub entry_point_result: EntryPointResult,

    pub on_unhandled_rejection: Cell<OnUnhandledRejection>,
    pub on_unhandled_rejection_ctx: Cell<Option<*mut c_void>>,
    pub on_unhandled_rejection_exception_list: Cell<Option<NonNull<ExceptionList>>>,
    pub unhandled_error_counter: Cell<usize>,
    /// `bun test`: what is running is a test or a hook of Vitest's. There, an error that a `process` listener takes is
    /// not the runner's, and arrays of different lengths are never equal.
    pub is_running_vitest_entry: Cell<bool>,
    /// When set, `print_error_instance_body` calls this with the remapped
    /// `ZigException` (same lifecycle as the GitHub Actions annotation hook),
    /// so observers can read name/message/stack without re-running the
    /// formatter. Installed by `bun test --reporter=junit`.
    pub on_print_error_zig_exception: Cell<Option<fn(&ZigException<'_>)>>,
    pub(crate) is_handling_uncaught_exception: Cell<bool>,
    pub emits_async_hooks_events: Cell<bool>,
    pub(crate) exit_on_uncaught_exception: Cell<bool>,
    /// An unhandled report prints and returns; it does not end the process. Set by the interactive
    /// `bun repl` and by `bun build --app`, where a report from one page must not stop the build.
    pub suppress_fatal_uncaught: Cell<bool>,
    exits_like_node: Cell<bool>,
    reports_rejection: Cell<bool>,
    /// Set while `expect(fn).toThrow()` reads what `fn` rejects: that goes to its hook and does
    /// not end the process. `UnhandledRejectionScope::apply` puts it back.
    pub unhandled_rejections_quiet: Cell<bool>,
    /// An earlier `--hot` run ended with an unhandled error. Its `beforeExit` listeners are still registered.
    hot_run_failed: Cell<bool>,
    /// The watcher's loop turned after an unhandled error, so that error did not stop the timers.
    pub timers_ran_after_error: Cell<bool>,

    pub aggressive_garbage_collection: Cell<GCLevel>,

    pub module_loader: ModuleLoader::ModuleLoader,
    /// Kept between calls of `Bun.TOML.parse` and its siblings.
    pub text_format_arena: Cell<Option<bun_alloc::Arena>>,

    pub gc_controller: crate::GarbageCollectionController,
    /// The `WebWorker` whose thread this VM runs on (`None` on the main thread).
    /// The thread holds a ref on it for its whole life.
    pub worker: Cell<Option<*const c_void>>,
    /// Workers created on this thread and not yet released by it. Parent-thread
    /// only: `WebWorker::create` pushes, `release_parent_poll_ref` removes,
    /// `teardown` takes the rest for `join_child_workers`.
    pub child_workers: JsCell<Vec<*mut crate::web_worker::WebWorker>>,
    /// This VM's live pool jobs (`bun_jsc::job`); JS thread only.
    pub(crate) jobs: JsCell<crate::job::JobList>,
    /// The door out of this thread (`bun_jsc::vm_handle`): tickets for work
    /// that leaves it are taken here, and `teardown` waits on it.
    handle: crate::VmHandle,
    pub pending_ipc: Cell<Option<PendingIpc>>,
    pub hot_reload_counter: Cell<u32>,

    pub debugger: Cell<Option<&'static crate::debugger::Debugger>>,
    pub(crate) debugger_of_worker: core::cell::OnceCell<Box<crate::debugger::Debugger>>,
    pub(crate) has_started_debugger: Cell<bool>,

    pub is_inside_deferred_task_queue: core::cell::Cell<bool>,
    /// Set by a deferred task that can call JS, so the checkpoint drains microtasks again after the queue.
    pub deferred_task_called_js: Cell<bool>,
    /// When true, drainMicrotasksWithGlobal is suppressed.
    pub(crate) suppress_microtask_drain: core::cell::Cell<bool>,
    /// Set when a `bun test` test or hook finishes. The next microtask drain with no JS on the stack runs the next one.
    pub has_pending_test_step: core::cell::Cell<bool>,

    pub channel_ref: Async::KeepAlive,
    pub channel_ref_overridden: Cell<bool>,
    pub channel_ref_should_ignore_one_disconnect_event_listener: Cell<bool>,

    /// A set of extensions that exist in the require.extensions map.
    pub commonjs_custom_extensions:
        JsCell<bun_collections::StringArrayHashMap<crate::node_module_module::CustomLoader>>,
    pub has_mutated_built_in_extensions: Cell<u32>,

    pub initial_script_execution_context_identifier: i32,

    /// Owns what script running in this VM's global opens. `bun test --isolate`
    /// stops it at every file swap.
    pub(crate) root_context: crate::ScriptExecutionContext,
    /// What native code continues on behalf of a context that is gone runs in: always stopped,
    /// so what it arms is closed at once.
    pub(crate) dead_context: crate::ScriptExecutionContext,
    /// The contexts made for `Bun.ModuleGraph`s, by id, stopped or not. Empty:
    /// every context question has the root context for an answer.
    pub(crate) graph_contexts: JsCell<
        bun_collections::ArrayHashMap<
            crate::ContextId,
            bun_ptr::AliasableBox<crate::ScriptExecutionContext>,
        >,
    >,
    /// The context native code has entered ([`enter_context`](Self::enter_context)) and not yet
    /// left: whose script the native code that is running continues. `None` when nothing is
    /// entered, which is how script mostly runs. The dead context's, for one entered as gone (its
    /// graph has been collected; its context may not have been stopped yet: that is queued from
    /// the finalizer). Not the current context: that is what the async context says.
    pub(crate) entered_context: Cell<Option<crate::ContextId>>,
    pub(crate) is_in_on_resolve: Cell<bool>,
    pub test_isolation_enabled: Cell<bool>,
    /// Counts `bun test --isolate` file swaps. The realm's context keeps its identifier across
    /// them, so a timer or pool job of the realm's remembers the count it was made under: one
    /// made under an earlier count is the finished file's, and is dropped.
    pub test_isolation_generation: Cell<u32>,
    pub test_isolation_state: TestIsolationState,

    /// `!Unpin`: fields being dropped still reach the VM through [`get`](Self::get).
    _pin: core::marker::PhantomPinned,
}

#[derive(Default)]
pub struct TestIsolationState {
    pub saved_cwd: JsCell<Option<Box<[u8]>>>,
    /// The time zone the test runner applied at startup (`TZ`, default
    /// `Etc/UTC`). Empty means no override (local time). With `--isolate`, re-applied
    /// after every file so a `process.env.TZ` write stays with the file that made it.
    pub time_zone: OnceCell<Box<[u8]>>,
    /// The proxy env keys as the env map held them at startup, restored after
    /// every file. See [`crate::rare_data::ProxyEnvSnapshot`].
    pub proxy_env: OnceCell<crate::rare_data::ProxyEnvSnapshot>,
    /// The synthetic allocation limit at startup, restored after every file.
    /// `setSyntheticAllocationLimitForTesting` lowers it process-wide.
    pub synthetic_allocation_limit: Cell<Option<usize>>,
    /// `--isolate=modules`: all files share one global object, and each gets its own `Bun.ModuleGraph`.
    pub shares_global: Cell<bool>,
    /// The context of the running file's graph. Its callbacks run in this context.
    pub file_context: Cell<crate::ContextId>,
    /// What the outgoing file gives back once its realm is retired. See
    /// [`VirtualMachine::release_at_retirement`].
    at_retirement: JsCell<Vec<Box<dyn FnOnce()>>>,
}

// ──────────────────────────────────────────────────────────────────────────
// FFI declarations
// ──────────────────────────────────────────────────────────────────────────

/// Keep in sync with NodeAsyncHooks.h and internal/async_hooks.ts.
#[repr(u8)]
#[derive(Copy, Clone)]
pub enum AsyncHooksEvent {
    TimeoutInit = 0,
    ImmediateInit = 1,
    TimeoutBefore = 2,
    ImmediateBefore = 3,
    TimerAfter = 4,
    TimerDestroy = 5,
    Argon2Request = 11,
    PBKDF2Request = 16,
    RandomBytesRequest = 17,
    ScryptRequest = 19,
    HTTPIncomingMessageInit = 21,
    HTTPClientRequestInit = 22,
    WrapCallback = 23,
    WrapDestroy = 24,
    EntryPointStart = 25,
    EntryPointEnd = 26,
    UncaughtException = 27,
    UncaughtExceptionHandled = 28,
    UncaughtExceptionUnhandled = 29,
}

/// Mirrors `UncaughtExceptionOrigin` in BunProcess.cpp.
#[repr(i32)]
#[derive(Copy, Clone, PartialEq, Eq)]
enum UncaughtExceptionOrigin {
    Exception = 0,
    Rejection = 1,
    EntryPointRejection = 2,
    EntryPointException = 3,
}

// `JSGlobalObject` is an opaque `UnsafeCell`-backed ZST handle, so
// `&JSGlobalObject` is ABI-identical to a non-null `JSGlobalObject*` and C++
// mutating VM/process state through it is interior mutation invisible to Rust.
unsafe extern "C" {
    safe fn Bun__handleUncaughtException(
        global: &JSGlobalObject,
        err: JSValue,
        origin: c_int,
        substitute_error: &mut JSValue,
    ) -> c_int;
    safe fn Bun__observesUncaughtExceptions(global: &JSGlobalObject) -> bool;
    safe fn Bun__resolveWithPackageMap(
        global: &JSGlobalObject,
        map: JSValue,
        specifier: &bun_core::String,
        referrer: JSValue,
        is_esm: bool,
    ) -> JSValue;
    safe fn Bun__hasAuxiliaryCaptureCallbacks(global: &JSGlobalObject) -> bool;
    safe fn Bun__hasUncaughtExceptionHandler(global: &JSGlobalObject, at_entry_point: bool)
    -> bool;
    safe fn Bun__handleUnhandledRejection(
        global: &JSGlobalObject,
        reason: JSValue,
        promise: JSValue,
    ) -> c_int;
    safe fn Bun__emitHandledPromiseEvent(global: &JSGlobalObject, promise: JSValue) -> bool;
    /// ModuleGraph.cpp: the context of the innermost `Bun.ModuleGraph` the
    /// current async context is inside of, or null.
    // Round-tripped opaquely through C++ (from `Bun__ScriptExecutionContext__create`).
    #[allow(improper_ctypes)]
    safe fn Bun__currentGraphContext(
        global: &JSGlobalObject,
    ) -> *const crate::ScriptExecutionContext;
    /// The identifier of the global's `WebCore::ScriptExecutionContext`.
    safe fn Zig__GlobalObject__contextIdentifier(global: &JSGlobalObject) -> u32;
    /// ModuleGraph.cpp: make the graph of this `WebCore::ScriptExecutionContext` current;
    /// returns the async context to restore.
    /// (Empty: there was nothing to do.)
    fn Bun__ModuleGraph__enterContext(
        dom_context: *mut c_void,
        gone: &mut bool,
        entered: &mut *const JSGlobalObject,
    ) -> JSValue;
    safe fn Bun__ModuleGraph__enterRootContext(global: &JSGlobalObject) -> JSValue;
    safe fn Bun__ModuleGraph__leaveEnteredContexts(global: &JSGlobalObject) -> JSValue;
    safe fn Bun__ModuleGraph__leaveContext(global: &JSGlobalObject, previous: JSValue);
    /// ModuleGraph.cpp: deliver an uncaught exception to the `onError` of the `Bun.ModuleGraph` in
    /// whose context it was thrown (the `Exception` carries it; a bare value: the context that is
    /// current), or an unhandled rejection whose owner promiseRejectionTracker decided. true:
    /// delivered (no test failure, exit code or `--unhandled-rejections` policy); false: not a
    /// graph's, continue with the normal thread-wide handling.
    safe fn Bun__ModuleGraph__handleUncaughtException(
        global: &JSGlobalObject,
        exception: JSValue,
    ) -> bool;
    /// The `Bun.ModuleGraph` a promise rejected now is reported to (its context is current and it, or
    /// a graph that made it, has an `onError`), or null.
    safe fn Bun__ModuleGraph__rejecting(global: &JSGlobalObject) -> JSValue;
    safe fn Bun__ModuleGraph__handleUnhandledRejection(
        global: &JSGlobalObject,
        reason: JSValue,
        owner: JSValue,
    ) -> bool;

    safe fn Process__dispatchOnBeforeExit(global: &JSGlobalObject, code: u8);
    safe fn Process__dispatchOnExit(global: &JSGlobalObject, code: u8);
    safe fn Bun__closeAllSQLiteDatabasesForTermination(global: &JSGlobalObject);
    safe fn Bun__closeAllNodeSqliteDatabasesForTermination(global: &JSGlobalObject);
    safe fn Bun__WebView__closeAllForTermination();
    safe fn Zig__GlobalObject__prepareForDestruction(global: &JSGlobalObject);
    safe fn Zig__GlobalObject__forbidExecution(global: &JSGlobalObject);
    safe fn Zig__GlobalObject__stopActiveDOMObjectsForTestIsolation(global: &JSGlobalObject);
    safe fn Zig__GlobalObject__retireForTestIsolation(global: &JSGlobalObject);
    safe fn Bun__TestFile__enterModuleGraph(global: &JSGlobalObject) -> u32;
    safe fn Bun__Process__resetArgv(global: &JSGlobalObject);
    safe fn Bun__TestFile__leaveModuleGraph(global: &JSGlobalObject);
    safe fn Zig__GlobalObject__retireDerivedRealmsForTestIsolation(global: &JSGlobalObject);
    safe fn Zig__GlobalObject__destructOnExit(global: &JSGlobalObject);
    safe fn WebWorker__teardownJSCVM(global: &JSGlobalObject);
}

bun_core::define_scoped_log!(teardown_log, Worker, hidden);

pub use bun_options_types::context::HotReload;

/// The `bun build --compile` executable's embedded module graph, if this
/// process is one: set when the first VM is created with it, the same for
/// every VM after.
static STANDALONE_MODULE_GRAPH: std::sync::OnceLock<
    &'static dyn bun_resolver::StandaloneModuleGraph,
> = std::sync::OnceLock::new();

/// See [`STANDALONE_MODULE_GRAPH`]. Any thread.
pub fn standalone_module_graph() -> Option<&'static dyn bun_resolver::StandaloneModuleGraph> {
    STANDALONE_MODULE_GRAPH.get().copied()
}

/// InternalModuleRegistry::generateModule: ahead-of-time bytecode for internal module `id` from a `bun build --compile`
/// executable (process-lifetime bytes JSC may alias), if this process is one and it carries it.
#[unsafe(no_mangle)]
pub extern "C" fn Bun__standaloneInternalModuleBytecode(
    _vm: *mut c_void,
    id: u32,
    bytes: &mut *const u8,
    size: &mut usize,
    entry_offset: &mut u32,
) -> bool {
    let Some(graph) = standalone_module_graph() else {
        return false;
    };
    let Some((found, found_entry_offset)) = graph.builtin_module_bytecode(id) else {
        return false;
    };
    // `found` points into the executable's mapped section.
    *bytes = found.cast::<u8>();
    *size = found.len();
    *entry_offset = found_entry_offset;
    true
}

#[unsafe(no_mangle)]
pub extern "C" fn Bun__hasStandaloneModuleGraph() -> bool {
    standalone_module_graph().is_some()
}

/// `StandaloneGlobalObject::moduleLoaderResolve`: an embedded import specifier names its file directly, so it resolves
/// without entering the resolver. Returns the graph's own spelling of the key (the same bytes on POSIX; on Windows the
/// canonical separator form) so every importer lands on one registry entry, or null if `name` is not an embedded file.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn Bun__standaloneModuleKey(
    name: *const u8,
    len: usize,
    out_len: &mut usize,
) -> *const u8 {
    // SAFETY: `name[..len]` is the caller's live 8-bit string buffer.
    let name = unsafe { bun_core::ffi::slice(name, len) };
    if !bun_options_types::standalone_path::is_bun_standalone_file_path(name) {
        return core::ptr::null();
    }
    let file = standalone_module_graph().and_then(|graph| graph.find_assume_standalone_path(name));
    match file.and_then(crate::compiled_program::key_of_named_file) {
        Some(canonical) => {
            *out_len = canonical.len();
            canonical.as_ptr()
        }
        None => core::ptr::null(),
    }
}

/// `StandaloneGlobalObject::moduleLoaderFetch`: an embedded key whose file carries a serialized ES module record, i.e.
/// one the loader can register ahead of JSC's graph walk (CommonJS, JSON, assets take the normal path).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn Bun__standaloneModuleHasModuleInfo(name: *const u8, len: usize) -> bool {
    // SAFETY: `name[..len]` is the caller's live 8-bit string buffer.
    let name = unsafe { bun_core::ffi::slice(name, len) };
    bun_options_types::standalone_path::is_bun_standalone_file_path(name)
        && standalone_module_graph().is_some_and(|graph| graph.has_module_info(name))
}

/// The executable's pre-resolved module graph blob and module-info slot table (`JSVMClientData::prelinkedModuleGraph`);
/// false when there is none. Both spans live as long as the process.
#[unsafe(no_mangle)]
pub extern "C" fn Bun__standalonePrelinkedModuleGraph(
    blob: &mut *const u8,
    blob_len: &mut usize,
    slot_table: &mut *const u8,
    slot_table_len: &mut usize,
) -> bool {
    let Some((graph, slots)) =
        standalone_module_graph().map(|graph| graph.prelinked_module_graph())
    else {
        return false;
    };
    if graph.is_empty() || slots.is_empty() {
        return false;
    }
    *blob = graph.as_ptr();
    *blob_len = graph.len();
    *slot_table = slots.as_ptr();
    *slot_table_len = slots.len();
    true
}

/// The graph module index of an embedded module key, or `u32::MAX` when it is not a module of the pre-resolved graph.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn Bun__standalonePrelinkedModuleIndex(name: *const u8, len: usize) -> u32 {
    // SAFETY: `name[..len]` is the caller's live 8-bit string buffer.
    let name = unsafe { bun_core::ffi::slice(name, len) };
    if !bun_options_types::standalone_path::is_bun_standalone_file_path(name) {
        return u32::MAX;
    }
    standalone_module_graph().map_or(u32::MAX, |graph| graph.prelinked_module_index(name))
}

/// The module key (canonical embedded name) of graph module `index`; null if out of range.
#[unsafe(no_mangle)]
pub extern "C" fn Bun__standalonePrelinkedModuleName(index: u32, out_len: &mut usize) -> *const u8 {
    match standalone_module_graph().and_then(|graph| graph.prelinked_module_name(index)) {
        Some(name) => {
            *out_len = name.len();
            name.as_ptr()
        }
        None => core::ptr::null(),
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Nested types
// ──────────────────────────────────────────────────────────────────────────

#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Eq, Default)]
pub enum GCLevel {
    #[default]
    None = 0,
    Mild = 1,
    Aggressive = 2,
}

/// What the report of an uncaught error does when no listener takes the error.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Unhandled {
    /// Print it and end the process with status 1, as node does.
    Exit,
    /// Print it and return to the caller.
    KeepAlive,
    /// Print it and return to the caller. The run ends once the caller is done.
    ExitAfterCaller,
}

pub struct UnhandledRejectionScope {
    pub ctx: Option<*mut c_void>,
    pub(crate) on_unhandled_rejection: OnUnhandledRejection,
    pub(crate) count: usize,
    pub(crate) quiet: bool,
}

impl UnhandledRejectionScope {
    pub fn apply(&self, vm: &VirtualMachine) {
        vm.on_unhandled_rejection.set(self.on_unhandled_rejection);
        vm.on_unhandled_rejection_ctx.set(self.ctx);
        vm.unhandled_error_counter.set(self.count);
        vm.unhandled_rejections_quiet.set(self.quiet);
    }
}

/// Thread-local VM holder. Wired to the
/// crate-level `VirtualMachine::get()`/`set_current()` accessors.
pub(crate) struct VMHolder;

static MAIN_THREAD_VM: core::sync::atomic::AtomicPtr<VirtualMachine> =
    core::sync::atomic::AtomicPtr::new(core::ptr::null_mut());

// `#[thread_local]` (bare `__thread` slot) instead of `thread_local!` macro:
// `LocalKey::__getit` adds a lazy-init check + on some targets a
// `pthread_getspecific` round-trip per access. `get_mut_ptr()` (which reads `VM`) is the
// highest-fan-in accessor on the per-request path — every
// `VirtualMachine::get()` reaches it ≥3× per
// `run_callback`. Const-init `Cell<ptr>` has no destructor, so no
// `LocalKey` registration is needed. Module-level because Rust forbids
// associated `static`s; the `VMHolder` namespace is preserved via the
// `#[inline(always)]` accessor below.
#[thread_local]
static VM: Cell<Option<*mut VirtualMachine>> = Cell::new(None);
#[thread_local]
static CACHED_GLOBAL_OBJECT: Cell<Option<*mut JSGlobalObject>> = Cell::new(None);

impl VMHolder {
    #[inline(always)]
    fn set_cached_global_object(g: Option<*mut JSGlobalObject>) {
        CACHED_GLOBAL_OBJECT.set(g)
    }

    /// SAFETY: `global` is this thread's, and stays reachable until another replaces it or the heap is destroyed.
    #[unsafe(no_mangle)]
    unsafe extern "C" fn Bun__setDefaultGlobalObject(global: *mut JSGlobalObject) {
        if let Some(vm_instance) = VM.get() {
            let vm = VirtualMachine::get();
            vm.global.0.set(global);
            if vm.is_main_thread.get() {
                MAIN_THREAD_VM.store(vm_instance, core::sync::atomic::Ordering::Release);
            }
        }
        CACHED_GLOBAL_OBJECT.set(Some(global));
    }

    #[unsafe(no_mangle)]
    extern "C" fn Bun__getDefaultGlobalObject() -> Option<NonNull<JSGlobalObject>> {
        if let Some(g) = CACHED_GLOBAL_OBJECT.get() {
            return NonNull::new(g);
        }
        if let Some(vm) = VirtualMachine::get_or_null() {
            CACHED_GLOBAL_OBJECT.set(Some(vm.global.get()));
        }
        None
    }

    /// WebKit's `WTF::RunLoop` calls this through a weak symbol, so nothing in this repository names it. Without it a Worker's run loop isn't Bun's.
    #[unsafe(no_mangle)]
    extern "C" fn Bun__thisThreadHasVM() -> bool {
        VM.get().is_some()
    }

    /// Node parity: `process.kill(self, sig)` with no JS handler for `sig`
    /// flushes the profiles before sending the (likely fatal) signal,
    /// mirroring node's `Kill` binding. Idempotent via `Option::take`
    /// (the compile cache is written again at a real exit; a bytecode order
    /// recording is written once and ends there). The recording is the main
    /// thread's to write: a Worker that sends the signal leaves none.
    #[unsafe(no_mangle)]
    pub(crate) extern "C" fn Bun__writeProfilesBeforeSelfKill(signal_ends_process: bool) {
        if !VirtualMachine::is_loaded() {
            return;
        }
        let vm = VirtualMachine::get();
        vm.write_profiles();
        vm.end_v8_coverage();
        // Node runs RunAtExit (incl. compile cache) on self-directed fatal signals. Non-latching:
        // the signal may prove non-fatal, and latching here would no-op the real exit's persist.
        // https://github.com/nodejs/node/blob/main/src/env.cc (AtExit(FlushCompileCache))
        crate::node_compile_cache::persist_now();
        // Written once, and writing it ends the recording: only before a signal that is sure to end the process, not
        // one a program sends itself along the way (SIGTSTP on Ctrl-Z, SIGWINCH, one that is being ignored, ...).
        if signal_ends_process && vm.is_main_thread() {
            crate::bytecode_order_recorder::write_at_exit(vm, standalone_module_graph());
        }
    }
}

#[thread_local]
pub static IS_MAIN_THREAD_VM: Cell<bool> = Cell::new(false);

static V8_COVERAGE_WAS_STARTED: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);

static IS_SMOL_MODE: core::sync::atomic::AtomicBool = core::sync::atomic::AtomicBool::new(false);

#[inline]
pub fn is_smol_mode() -> bool {
    IS_SMOL_MODE.load(core::sync::atomic::Ordering::Relaxed)
}

#[derive(Default)]
pub struct ExitHandler {
    pub exit_code: Cell<u8>,
    /// `bun test` sets this at the end of a run unless `node:test` APIs were used: jest and vitest never fire a test file's `process.on('exit')` listeners.
    pub skip_exit_listeners: Cell<bool>,
    /// `process.exit()`, a fatal error or the end of a `bun test` run, as opposed to the event loop running dry.
    /// See `VirtualMachine::exit_tears_down_napi_envs`.
    pub requested: Cell<bool>,
}

impl ExitHandler {
    #[unsafe(no_mangle)]
    pub(crate) extern "C" fn Bun__getExitCode(vm: &VirtualMachine) -> u8 {
        vm.exit_handler.exit_code.get()
    }

    #[unsafe(no_mangle)]
    pub(crate) extern "C" fn Bun__VM__noteEntryEvaluationStarted(vm: &VirtualMachine) {
        vm.entry_evaluation_started.set(!vm.is_in_preload.get());
    }

    /// Only a worker's start (`wait_for_worker_entry_evaluation`) and the channel to the parent process wait on this;
    /// any other VM answers `true` so the hook's registry probe never runs there.
    #[unsafe(no_mangle)]
    pub(crate) extern "C" fn Bun__VM__entryEvaluationStarted(vm: &VirtualMachine) -> bool {
        vm.entry_evaluation_started.get()
            || (vm.worker.get().is_none() && vm.pending_ipc.get().is_none())
    }

    /// The module-registry key of the current entry load's root: the
    /// `bun:main` wrapper when the entry is transpiled through it, else the
    /// entry path itself (see `reload_entry_point`). Borrowed.
    #[unsafe(no_mangle)]
    pub(crate) extern "C" fn Bun__VM__entryRootKey(
        vm: &VirtualMachine,
    ) -> bun_core::StringView<'_> {
        if !vm.transpiler.get().options.disable_transpilation
            && vm.main_entry_point.get() == MainEntryPoint::File
        {
            bun_core::StringView::static_(MAIN_FILE_NAME)
        } else {
            // With no entry module there is no root, and no key matches.
            bun_core::StringView::borrow_utf8(vm.main().unwrap_or_default())
        }
    }

    #[unsafe(no_mangle)]
    pub(crate) extern "C" fn Bun__VM__shouldLookForServer(vm: &VirtualMachine) -> bool {
        vm.main_entry_point.get() == MainEntryPoint::Compiled
            && !vm.did_look_for_server.get()
            && !vm.transpiler.get().options.disable_transpilation
    }

    #[unsafe(no_mangle)]
    pub(crate) extern "C" fn Bun__VM__didLookForServer(vm: &VirtualMachine) {
        vm.did_look_for_server.set(true);
    }

    #[unsafe(no_mangle)]
    pub(crate) extern "C" fn Bun__setExitCode(vm: &VirtualMachine, code: u8) {
        vm.exit_handler.exit_code.set(code);
    }

    pub(crate) fn dispatch_on_exit(vm: &VirtualMachine) {
        let exit_code = vm.exit_handler.exit_code.get();
        // `process.on('exit')` handlers are user script (see `on_exit`).
        if vm.script_allowed() && !vm.exit_handler.skip_exit_listeners.get() {
            Process__dispatchOnExit(vm.global(), exit_code);
        }
        if vm.worker.get().is_none() {
            Bun__WebView__closeAllForTermination();
        }
    }

    pub(crate) fn dispatch_on_before_exit(vm: &VirtualMachine) {
        if !vm.script_allowed() {
            return;
        }
        let exit_code = vm.exit_handler.exit_code.get();
        let global = vm.global();
        let _ = jsc::from_js_host_call_generic(global, || {
            Process__dispatchOnBeforeExit(global, exit_code)
        });
        let _ = global.handle_rejected_promises();
    }
}

pub(crate) fn pretends_to_be_node() -> bool {
    bun_options_types::node_module_flags::PRETEND_TO_BE_NODE
        .load(core::sync::atomic::Ordering::Relaxed)
}

unsafe extern "C" {
    safe fn Bun__exceptionThatThrew(global: &JSGlobalObject, value: JSValue) -> JSValue;
    safe fn Bun__locateFatalException(
        global: &JSGlobalObject,
        err: JSValue,
        is_rejection: bool,
    ) -> JSValue;
    safe fn Bun__buildErrorAsSyntaxError(global: &JSGlobalObject, error: JSValue) -> JSValue;
    safe fn Bun__printFatalException(
        global: &JSGlobalObject,
        err: JSValue,
        location: JSValue,
    ) -> bool;
}

pub const MAIN_FILE_NAME: &[u8] = b"bun:main";

/// Instead of storing timestamp as a i128, we store it as a u64.
/// We subtract the timestamp from Jan 1, 2000 (Y2K)
pub(crate) const ORIGIN_RELATIVE_EPOCH: i128 = 946_684_800 * 1_000_000_000;

// ──────────────────────────────────────────────────────────────────────────
// VirtualMachine impl — core surface (compiles at this tier)
// ──────────────────────────────────────────────────────────────────────────

/// RAII guard returned by [`VirtualMachine::auto_gc_on_drop`]. Calls
/// [`VirtualMachine::auto_garbage_collect`] when dropped.
#[must_use = "dropping immediately runs GC now; bind to `let _gc = ...` to defer to scope end"]
pub struct AutoGcOnDrop<'a> {
    vm: &'a VirtualMachine,
}

impl Drop for AutoGcOnDrop<'_> {
    #[inline]
    fn drop(&mut self) {
        self.vm.auto_garbage_collect();
    }
}

/// RAII guard that scopes [`VirtualMachine::enable_macro_mode`] /
/// [`VirtualMachine::disable_macro_mode`].
#[must_use = "macro mode is disabled on drop; bind to a named local"]
pub struct MacroModeGuard<'a> {
    vm: &'a VirtualMachine,
}
impl<'a> MacroModeGuard<'a> {
    #[inline]
    pub fn new(vm: &'a VirtualMachine) -> Self {
        // Reentrant: only the outermost guard flips the VM into macro mode and
        // back; inner guards (e.g. a macro that calls
        // `Bun.Transpiler#transformSync` which itself enters a guard) just bump
        // the depth so their `Drop` doesn't reset `macro_mode`/`event_loop`/
        // `transpiler.target`/`transpiler_store.enabled` underneath the outer.
        vm.macro_guard_depth.update(|n| n + 1);
        if vm.macro_guard_depth.get() == 1 {
            vm.enable_macro_mode();
        }
        Self { vm }
    }
}
impl Drop for MacroModeGuard<'_> {
    #[inline]
    fn drop(&mut self) {
        let vm = self.vm;
        vm.macro_guard_depth.update(|n| n.saturating_sub(1));
        if vm.macro_guard_depth.get() == 0 {
            vm.disable_macro_mode();
        }
    }
}

// `VirtualMachine` is deliberately `!Send + !Sync` (its raw-pointer fields
// make it so): a `&VirtualMachine`, a pointer to it or to its loops cannot be
// carried to another thread. Other threads hold a `bun_jsc::Ticket` /
// `VmHandle` and reach the VM only by posting to it. Fields mutated post-init
// are cells: script re-enters the VM under any call, so nothing borrows it as `&mut`.
// Fails to compile ("multiple applicable items") if `VirtualMachine` is
// `Send` or `Sync`.
const _: () = {
    trait AmbiguousIfImpl<A> {
        fn some_item() {}
    }
    impl<T: ?Sized> AmbiguousIfImpl<()> for T {}
    impl<T: ?Sized + Send> AmbiguousIfImpl<u8> for T {}
    impl<T: ?Sized + Sync> AmbiguousIfImpl<u16> for T {}
    let _ = <VirtualMachine as AmbiguousIfImpl<_>>::some_item;
};

impl VirtualMachine {
    /// The current thread's VM: allocated in [`Self::init`], freed once the thread is done with script.
    #[inline(always)]
    pub fn get() -> &'static VirtualMachine {
        // SAFETY: the thread-local pointer set by
        // `init()`; non-null while a VM is installed; the allocation outlives
        // everything the thread runs on it.
        unsafe { &*Self::get_mut_ptr() }
    }

    /// The pointer [`Self::init`] allocated, for freeing the VM and for handing it to C++.
    ///
    /// Reached several times per `run_callback`. An `.expect()` here
    /// emitted a check + cold-path panic-format branch on every call;
    /// `unwrap_unchecked` collapses to one TLS load. The "no VM on this
    /// thread" case is a programmer error (host_fn reached before `init()`),
    /// not a recoverable condition — keep the diagnostic in debug builds only.
    #[inline(always)]
    pub fn get_mut_ptr() -> *mut VirtualMachine {
        debug_assert!(
            Self::is_loaded(),
            "VirtualMachine.get() called with no VM on this thread",
        );
        // SAFETY: every caller is reached from a JS host_fn / event-loop tick,
        // which by construction runs after `init()` installed `VMHolder::VM`
        // for this thread.
        unsafe { VM.get().unwrap_unchecked() }
    }

    #[inline(always)]
    pub fn get_or_null() -> Option<&'static VirtualMachine> {
        // SAFETY: as in `get`.
        VM.get().map(|vm| unsafe { &*vm })
    }

    /// Returns the main thread's VM. Callable from any thread. The VM is never freed, but other
    /// threads may only touch its thread-safe state.
    pub fn get_main_thread_vm() -> Option<*mut VirtualMachine> {
        let p = MAIN_THREAD_VM.load(core::sync::atomic::Ordering::Acquire);
        if p.is_null() { None } else { Some(p) }
    }

    #[inline]
    pub fn is_loaded() -> bool {
        VM.get().is_some()
    }

    /// Live until teardown or an isolation swap, whatever the lifetime says.
    #[inline(always)]
    pub fn global(&self) -> &'static JSGlobalObject {
        // SAFETY: null, or a global object that C++ keeps reachable until then.
        unsafe { self.global.get().as_ref() }.unwrap_or_else(|| used_before_init())
    }

    /// The active event loop: `regular_event_loop`, or `macro_event_loop` while a macro runs.
    #[inline(always)]
    pub fn event_loop(&self) -> &EventLoop {
        // SAFETY: `event_loop` points at a sibling field of this VM from `init()` on.
        unsafe { &*self.event_loop.get() }
    }

    /// [`Self::event_loop`] type-erased, for the handles of the crates that cannot name it.
    #[inline(always)]
    pub fn event_loop_ptr(&self) -> *mut () {
        self.event_loop.get().cast_mut().cast()
    }

    /// A clone of this VM's uncounted [`crate::VmHandle`] — what something
    /// that refers to this VM from elsewhere holds. Work that leaves the thread
    /// on this VM's behalf takes a [`ticket`](Self::ticket) instead.
    #[inline]
    pub fn handle(&self) -> crate::VmHandle {
        self.handle.clone()
    }

    #[inline]
    pub(crate) fn handle_ref(&self) -> &crate::VmHandle {
        &self.handle
    }

    /// May native code enter user JavaScript right now? `true` in normal
    /// operation and while the exit handlers run; `false` once teardown has
    /// forbidden execution — the start of [`teardown`](Self::teardown), or
    /// already in `on_exit` for a worker its parent terminated. Node's
    /// `can_call_into_js()`. JS thread.
    ///
    /// This is **not** something callers of `JSValue::call` consult: once
    /// script is forbidden, the native→JS boundary itself
    /// (`Bun__JSValue__call`, WebCore's `JSEventListener`) turns a call into a
    /// silent no-op and JSC discards microtasks — the same model as Node's
    /// `InternalMakeCallback` and WebCore's `isJSExecutionForbidden`. Read it
    /// only for a *resource* decision that differs during teardown (e.g.
    /// "release this parked request instead of waiting for a JS consumer"),
    /// never as a guard in front of a call.
    #[inline]
    pub fn script_allowed(&self) -> bool {
        self.handle.script_allowed()
    }

    /// The context of the script that is calling: script is running, so its async context says
    /// whose it is. For a host function, a function exported to C++ that a C++ host function calls,
    /// a custom getter or setter, a Node-API function (an addon calls those from a callback script
    /// called, or from one of its own completions, which entered the context it was scheduled in).
    /// Helpers below take the context as a parameter; native code the event loop calls uses the
    /// [`ContextScope`] it entered ([`ContextScope::context`]).
    #[inline]
    pub fn context_of_caller(&self) -> &crate::ScriptExecutionContext {
        self.current_context()
    }

    /// `context` when it is a `Bun.ModuleGraph`'s (stopped or not), for an owner that only a graph's
    /// context stops.
    #[inline]
    pub fn as_graph_context<'a>(
        &self,
        context: &'a crate::ScriptExecutionContext,
    ) -> Option<&'a crate::ScriptExecutionContext> {
        (context.id() != self.root_context.id()).then_some(context)
    }

    /// `context` when it stops while the VM goes on: a `Bun.ModuleGraph`'s, and under
    /// `bun test --isolate` the realm's own, which stops with each test file.
    #[inline]
    pub fn as_context_that_stops_early<'a>(
        &self,
        context: &'a crate::ScriptExecutionContext,
    ) -> Option<&'a crate::ScriptExecutionContext> {
        if self.test_isolation_enabled.get() {
            return Some(context);
        }
        self.as_graph_context(context)
    }

    /// The context of the realm's own script: what belongs to the realm rather
    /// than to whichever `Bun.ModuleGraph` first needed it.
    #[inline]
    pub fn root_context(&self) -> &crate::ScriptExecutionContext {
        &self.root_context
    }

    /// What the running script's async context, or the [`ContextScope`] native code entered, says.
    /// With no script on the stack and no context entered it is nobody's in particular, so the
    /// realm's. The VM's own: everything else is handed a context (`context_of_caller`,
    /// [`ContextScope::context`]).
    fn current_context(&self) -> &crate::ScriptExecutionContext {
        if self.entered_context.get() == Some(self.dead_context.id()) {
            return &self.dead_context;
        }
        if self.graph_contexts.get().count() == 0 {
            return &self.root_context;
        }
        // SAFETY: a graph's context outlives every async context frame that names it, and the
        // realm's own is `root_context` (every global's context is made with it).
        unsafe { &*Bun__currentGraphContext(self.global()) }
    }

    /// The native code that is running continues the script of a `Bun.ModuleGraph` that was
    /// disposed (or is gone): a completion that entered its context, a handler run while that
    /// context is being stopped, what the graph's leftover microtasks call. Whatever it would
    /// report — a promise settled, an error — goes to nobody; its cleanup runs as always.
    pub fn reports_to_nobody(&self) -> bool {
        // (Asked from every native settle: from the event loop with no context entered the async
        // context names no graph, and the answer is no.)
        let context = self.current_context();
        context.id() != self.root_context.id() && context.is_stopped()
    }

    /// As [`reports_to_nobody`](Self::reports_to_nobody), for a call into script: the native
    /// code that is running entered the context of a `Bun.ModuleGraph` that was disposed (or is
    /// gone) — a completion, a handler run while the context is being stopped. `JSValue::call`
    /// makes such a call a no-op, as the same boundary does for a VM that forbids script. Not
    /// what a disposed graph's leftover script calls synchronously (a comparator, a handler of a
    /// synchronous transform): that is still its script running, which no scope entered.
    pub fn calls_nobody(&self) -> bool {
        self.entered_context
            .get()
            .is_some_and(|context| !self.is_context_live(context))
    }

    /// The context that tracks the timers set under `id`: a graph's, or the one standing in for
    /// graphs that are gone.
    pub(crate) fn timer_context(
        &self,
        id: crate::ContextId,
    ) -> Option<&crate::ScriptExecutionContext> {
        if id == self.dead_context.id() {
            return Some(&self.dead_context);
        }
        self.graph_context(id)
    }

    /// The context `id` names: the realm's, a `Bun.ModuleGraph`'s, or the dead one once that graph's is freed.
    pub fn context_of(&self, id: crate::ContextId) -> &crate::ScriptExecutionContext {
        if id == self.root_context.id() {
            return &self.root_context;
        }
        self.graph_context(id).unwrap_or(&self.dead_context)
    }

    /// The `Bun.ModuleGraph` context `id` names, until it is freed.
    pub fn graph_context(&self, id: crate::ContextId) -> Option<&crate::ScriptExecutionContext> {
        if self.graph_contexts.get().count() == 0 || id == self.root_context.id() {
            return None;
        }
        self.graph_contexts.get().get(&id).map(|context| &**context)
    }

    /// Whether the context `id` names has not stopped.
    #[inline]
    pub fn is_context_live(&self, id: crate::ContextId) -> bool {
        id == self.root_context.id()
            || self
                .graph_context(id)
                .is_some_and(|context| !context.is_stopped())
    }

    /// Native code reached from the event loop is about to continue what `context`'s script
    /// started (run a completion, start the next step): while the guard lives
    /// [`ContextScope::context`] is that context, and the script it calls belongs to it.
    ///
    /// A stopped context can still be entered, and one that is
    /// gone (freed, its graph collected, a realm `bun test --isolate` retired) is entered as a
    /// context that is always stopped: what is armed inside is closed at once, as for
    /// anything a disposed graph opens.
    pub fn enter_context(&self, context: crate::ContextId) -> ContextScope<'_> {
        let mut scope = ContextScope {
            vm: self,
            context,
            previous: JSValue::ZERO,
            entered: self.global.get().cast_const(),
            previous_entered: self.entered_context.replace(Some(context)),
        };
        if context == self.root_context.id() {
            if self.graph_contexts.get().count() != 0 && self.script_allowed() {
                scope.previous = Bun__ModuleGraph__enterRootContext(self.global());
            }
            return scope;
        }
        let entered = self.graph_contexts.get().get(&context).and_then(|context| {
            let dom_context = context.dom_context();
            if dom_context.is_null() || !self.script_allowed() {
                return None;
            }
            let mut gone = false;
            let mut realm = self.global.get().cast_const();
            // SAFETY: non-null ⇒ the `WebCore::ScriptExecutionContext` is alive.
            let previous =
                unsafe { Bun__ModuleGraph__enterContext(dom_context, &mut gone, &mut realm) };
            (!gone).then_some((previous, realm))
        });
        match entered {
            Some((previous, realm)) => {
                scope.previous = previous;
                scope.entered = realm;
            }
            None => {
                scope.context = self.dead_context.id();
                self.entered_context.set(Some(scope.context));
                if self.graph_contexts.get().count() != 0 && self.script_allowed() {
                    scope.previous = Bun__ModuleGraph__enterRootContext(self.global());
                }
            }
        }
        scope
    }

    /// With no script on the stack: while the guard lives nothing is entered, as at the top of the event loop.
    pub(crate) fn leave_entered_contexts(&self) -> ContextScope<'_> {
        ContextScope {
            vm: self,
            context: self.root_context.id(),
            previous: Bun__ModuleGraph__leaveEnteredContexts(self.global()),
            entered: self.global.get().cast_const(),
            previous_entered: self.entered_context.take(),
        }
    }

    /// Whether the running script may name by number (a timer id) something `owner`'s script
    /// made: the host may name anything; a graph's script its own and the host's (whose
    /// `globalThis` it shares anyway), never another graph's.
    pub fn context_may_name(
        &self,
        context: &crate::ScriptExecutionContext,
        owner: crate::ContextId,
    ) -> bool {
        match self.as_graph_context(context) {
            None => true,
            Some(current) => owner == current.id() || owner == self.root_context.id(),
        }
    }

    /// The groups a client socket opened by `context`'s script joins.
    pub fn client_socket_groups_in<'a>(
        &'a self,
        context: &'a crate::ScriptExecutionContext,
    ) -> &'a crate::rare_data::SocketGroups {
        let id = context.id();
        if id == self.root_context.id() {
            return &self.rare_data().socket_groups;
        }
        // Script of a stopped context (the dead one is stopped from the start) is still opening
        // things: what joins is closed on the next turn of the loop.
        if context.is_stopped() {
            self.stop_graph_context_again(id);
        }
        context.socket_groups()
    }

    /// Script of a disposed graph is still opening things in the graph's
    /// stopped context `id`: they go on the next turn of the loop, before the
    /// context can be freed.
    pub(crate) fn stop_graph_context_again(&self, id: crate::ContextId) {
        if id == self.dead_context.id() {
            if !self.dead_context.stop_again_is_queued() {
                self.enqueue_task(bun_event_loop::Task::new::<DeadContextStopAgain>(()));
            }
            return;
        }
        if self
            .graph_context(id)
            .is_some_and(|context| !context.stop_again_is_queued())
        {
            self.enqueue_task(bun_event_loop::Task::new::<GraphContextStopAgain>(id));
        }
    }

    /// One stop-phase sweep over the armed handles of this VM's contexts.
    /// Every `Bun.ModuleGraph` context of the realm goes with it.
    pub fn stop_context_handles(&self, reason: crate::StopReason) -> SweepResult {
        let mut result = self.root_context.stop_handles(reason);
        result = result.and(self.dead_context.stop(reason));
        // By index: an owner's callback may create or free a context.
        let mut i = 0;
        while let Some(context) = self.graph_contexts.get().values().get(i) {
            let context = context.as_non_null();
            // SAFETY: registered ⇒ not freed.
            result = result.and(unsafe { self.stop_graph_context(context, reason) });
            // SAFETY: as above.
            unsafe { context.as_ref() }.stop_dom_objects();
            i += 1;
        }
        result
    }

    /// `WebCore::ScriptExecutionContext` for a `Bun.ModuleGraph`: the
    /// context that owns what the graph's script opens.
    pub fn create_graph_context(
        &self,
        dom_context: *mut c_void,
        id: crate::ContextId,
    ) -> NonNull<crate::ScriptExecutionContext> {
        let owned =
            bun_ptr::AliasableBox::new(crate::ScriptExecutionContext::for_graph(id, dom_context));
        let context = owned.as_non_null();
        bun_core::handle_oom(
            self.graph_contexts
                .with_mut(|contexts| contexts.put(id, owned)),
        );
        context
    }

    /// Everything the graph's script opened goes (the graph was disposed, or
    /// its realm or VM is going). From here its timers, jobs and late
    /// completions are stale. One stop-phase sweep: may be repeated.
    ///
    /// # Safety
    /// `context` came from [`create_graph_context`](Self::create_graph_context)
    /// on this VM and was not freed; JS thread.
    pub unsafe fn stop_graph_context(
        &self,
        context: NonNull<crate::ScriptExecutionContext>,
        reason: crate::StopReason,
    ) -> SweepResult {
        // SAFETY: fn contract.
        let context = unsafe { context.as_ref() };
        let result = {
            // What stopping it makes its owners do (a connecting socket fails, a client drops
            // its queue) is done in its context: reported to nobody.
            let _context = self.enter_context(context.id());
            context.stop(reason)
        };
        self.jobs.get().cancel_of_context(context.id());
        if let Some(hooks) = runtime_hooks() {
            (hooks.cancel_timers)(self, Some(context));
        }
        result
    }

    /// The `WebCore::ScriptExecutionContext` that owned `context` is gone
    /// (possibly from a GC finalizer, where nothing may be closed): free it,
    /// after stopping what it still owns from the event loop.
    ///
    /// # Safety
    /// As [`stop_graph_context`](Self::stop_graph_context); the caller does
    /// not use `context` again.
    pub unsafe fn release_graph_context(&self, context: NonNull<crate::ScriptExecutionContext>) {
        // SAFETY: fn contract.
        let released = unsafe { context.as_ref() };
        released.dom_context_released();
        if released.owns_nothing() {
            // SAFETY: fn contract.
            unsafe { self.free_graph_context(released.id()) };
            return;
        }
        let task = GraphContextStopAndFree(released.id());
        self.enqueue_task(bun_event_loop::Task::new::<GraphContextStopAndFree>(task));
    }

    /// # Safety
    /// The context owns nothing, and nothing borrows it.
    unsafe fn free_graph_context(&self, id: crate::ContextId) {
        drop(
            self.graph_contexts
                .with_mut(|contexts| contexts.fetch_swap_remove(&id)),
        );
    }

    /// From here no script runs on this VM: JS entry is refused at the
    /// native→JS boundary (`Bun__JSValue__call`, `EventLoop::run_callback*`,
    /// WebCore's `JSEventListener`) and JSC discards microtasks. Both the
    /// ordinary teardown (after the stop phase) and a parent-terminated
    /// worker's exit (before it) go through here.
    fn forbid_script(&self) {
        Zig__GlobalObject__forbidExecution(self.global());
        self.handle.stop();
    }

    /// Which embedded loop is current (`event_loop` points at the regular loop
    /// except while a macro runs). Off-thread completions carry this so they
    /// land on the loop that was current when their work started.
    #[inline]
    pub fn current_loop_kind(&self) -> crate::LoopKind {
        if core::ptr::eq(self.event_loop.get(), &raw const self.regular_event_loop) {
            crate::LoopKind::Regular
        } else {
            debug_assert!(core::ptr::eq(
                self.event_loop.get(),
                &raw const self.macro_event_loop
            ));
            crate::LoopKind::Macro
        }
    }

    /// Let the main VM's heap take the executable's initial module graph without collecting: everything allocated
    /// while it loads is live, so collections before it finishes only re-mark it. The budget is what loading the graph
    /// reads (bytecode, records, string table; capped); after the first collection JSC's usual sizing applies. Workers load a fraction of the graph and
    /// keep the default.
    fn let_heap_take_initial_module_graph(
        &self,
        graph: &'static dyn bun_resolver::StandaloneModuleGraph,
    ) {
        unsafe extern "C" {
            safe fn JSC__Heap__setInitialAllocationBudget(vm: &VM, bytes: usize);
        }
        const MIN_BUDGET: usize = 8 * 1024 * 1024;
        const MAX_BUDGET: usize = 128 * 1024 * 1024;
        let budget = graph
            .module_graph_load_bytes()
            .clamp(MIN_BUDGET, MAX_BUDGET);
        if budget > MIN_BUDGET {
            JSC__Heap__setInitialAllocationBudget(self.jsc_vm(), budget);
        }
    }

    /// Hand the executable's shared bytecode string table (if any) to JSC as this VM's `DecoderStringTable`.
    fn install_bytecode_string_table(
        &self,
        graph: &'static dyn bun_resolver::StandaloneModuleGraph,
    ) {
        unsafe extern "C" {
            fn Bun__DecoderStringTable__install(vm: *mut VM, bytes: *const u8, len: usize);
        }
        let table = graph.bytecode_string_table();
        if table.is_empty() {
            return;
        }
        // SAFETY: `jsc_vm` set in `init()`; `table` is a mmapped process-lifetime span from the executable's own section.
        unsafe { Bun__DecoderStringTable__install(self.jsc_vm.get(), table.as_ptr(), table.len()) };
    }

    /// Safe `&VM` accessor for the JSC VM owned by this Bun VM. Set once in
    /// `init()` and live for the VM lifetime.
    #[inline(always)]
    pub fn jsc_vm(&self) -> &VM {
        // SAFETY: null, or a `JSC::VM` on which C++ holds a ref until `teardown` destroys it.
        unsafe { self.jsc_vm.get().as_ref() }.unwrap_or_else(|| used_before_init())
    }

    /// Call it after the transpile jobs have ended: their copies of the transpiler hold no count.
    fn stop_watcher(&self) {
        if self.bun_watcher.take().is_some() {
            self.transpiler.with_mut(|t| t.resolver.watcher = None);
        }
    }

    /// `event_loop().enter()` now, `.exit()` on drop.
    #[inline]
    pub fn enter_event_loop_scope(&self) -> crate::event_loop::EventLoopEnterGuard<'_> {
        self.event_loop().enter_scope()
    }

    /// `event_loop().enter()` now, `.exit_without_checkpoint()` on drop, for a
    /// dispatcher that drains microtasks itself: see
    /// [`EventLoop::enter_scope_without_checkpoint`].
    #[inline]
    pub fn enter_event_loop_scope_without_checkpoint(
        &self,
    ) -> crate::event_loop::EventLoopEnterNoCheckpointGuard<'_> {
        self.event_loop().enter_scope_without_checkpoint()
    }

    /// `vm.transpiler.env`, which lasts at least as long as the VM.
    #[inline]
    pub fn env_loader(&self) -> &'static bun_dotenv::Loader {
        self.transpiler.get().env()
    }

    /// The process-lifetime resolver `FileSystem` singleton.
    #[inline]
    pub fn fs(&self) -> &'static bun_resolver::fs::FileSystem {
        bun_resolver::fs::FileSystem::get()
    }

    /// The process cwd string.
    #[inline]
    pub fn top_level_dir(&self) -> &'static [u8] {
        self.fs().top_level_dir()
    }

    /// Read-then-zero `pending_unref_counter`. `swap(0)` so a concurrent
    /// `increment_pending_unref_counter()` from another thread can't be lost
    /// between the read and the reset.
    #[inline]
    pub fn take_pending_unref(&self) -> i32 {
        self.pending_unref_counter
            .swap(0, core::sync::atomic::Ordering::Relaxed)
    }

    /// The log that [`init`](Self::init) was lent.
    #[inline]
    pub fn log_ref(&self) -> Option<&bun_ast::Log> {
        // Reborrow `&mut Log` → `&Log`; the single `unsafe` deref lives in
        // `log_mut()` (set-once `Option<NonNull>` accessor pattern).
        self.log_mut().map(|l| &*l)
    }

    /// Safe `&mut bun_ast::Log` accessor. See [`Self::log_ref`].
    #[inline]
    #[allow(clippy::mut_from_ref)]
    pub fn log_mut(&self) -> Option<&mut bun_ast::Log> {
        // SAFETY: `init`'s caller keeps the log alive while the VM runs; single-JS-thread invariant.
        self.log.get().map(|mut p| unsafe { p.as_mut() })
    }

    /// Safe `&WebWorker` accessor for the optional owning worker. The
    /// `WebWorker` is a heap allocation owned by C++ that outlives this VM.
    #[inline]
    pub fn worker_ref(&self) -> Option<&crate::web_worker::WebWorker> {
        // SAFETY: `worker` is a `*const c_void` pointing at a heap `WebWorker`
        // owned by C++ that outlives this VM (BACKREF — see field decl).
        self.worker
            .get()
            .map(|w| unsafe { &*w.cast::<crate::web_worker::WebWorker>() })
    }

    /// For `print_with_source_map`.
    #[inline]
    pub fn source_map_handler<'a>(
        &'a self,
        cache: &'a RuntimeTranspilerCache,
        source_mapping_url: bun_ast::Range,
    ) -> RuntimeSourceMapHandler<'a> {
        RuntimeSourceMapHandler {
            source_mappings: &self.source_mappings,
            debugger: self.debugger.get(),
            cache,
            source_mapping_url,
            support: self.source_mappings.source_maps_support(),
        }
    }

    #[inline]
    pub fn rare_data(&self) -> &RareData {
        match self.rare_data.get() {
            Some(rare) => rare,
            None => self.init_rare_data(),
        }
    }

    #[cold]
    #[inline(never)]
    fn init_rare_data(&self) -> &RareData {
        self.rare_data.get_or_init(|| {
            let rd = Box::new(RareData::new());
            // Lets LSAN trace `RareData → group.head_sockets → us_socket_t`.
            bun_core::asan::register_root_region(
                core::ptr::from_ref::<RareData>(&*rd).cast(),
                core::mem::size_of::<RareData>(),
            );
            rd
        })
    }

    pub(crate) fn is_main_thread(&self) -> bool {
        self.worker.get().is_none()
    }

    pub fn is_inspector_enabled(&self) -> bool {
        self.debugger.get().is_some()
    }

    pub fn is_shutting_down(&self) -> bool {
        self.is_shutting_down.get()
    }

    pub fn has_run_cleanup_hooks(&self) -> bool {
        self.has_run_cleanup_hooks.get()
    }

    /// Exported to C++ as `Bun__VM__scriptExecutionStatus` via virtual_machine_exports.rs.
    pub fn script_execution_status(&self) -> crate::ScriptExecutionStatus {
        if self.is_shutting_down.get() || !self.script_allowed() {
            crate::ScriptExecutionStatus::Stopped
        } else {
            crate::ScriptExecutionStatus::Running
        }
    }

    /// Per-callback hot path: `drain_microtasks_once` calls
    /// this every time the microtask queue drains, and
    /// the only call site there is already gated on
    /// `event_loop_handle.is_some()`.
    #[inline(always)]
    pub fn uws_loop(&self) -> &'static uws::ThreadLoop {
        debug_assert!(
            self.event_loop_handle.get().is_some(),
            "uws event_loop_handle is null"
        );
        // SAFETY: set in `init()` on the JS thread before any host_fn /
        // event-loop tick runs; never cleared while the VM is live.
        unsafe { self.event_loop_handle.get().unwrap_unchecked() }
    }

    pub fn on_after_event_loop(&self) {
        #[cfg(not(windows))]
        if let Some(cb) = self.after_event_loop_callback.take() {
            let ctx = self.after_event_loop_callback_ctx.take();
            // SAFETY: `cb` was registered with the matching `ctx`.
            unsafe { cb(ctx.unwrap_or(core::ptr::null_mut())) };
        }
    }

    fn is_uws_loop_active(&self) -> bool {
        self.event_loop_handle.get().is_some_and(|h| h.is_active())
    }

    fn has_queued_work_excluding_immediates(&self) -> bool {
        let el = self.event_loop();
        self.active_tasks.get() > 0
            || el.has_pending_tasks()
            || el.has_yield_tasks()
            || el.has_pending_refs()
    }

    fn has_immediates(&self) -> bool {
        self.event_loop().immediate_task_count() > 0
    }

    /// What keeps the event loop alive beside the handles of the platform's loop.
    pub fn has_queued_work(&self) -> bool {
        self.has_queued_work_excluding_immediates() || self.has_immediates()
    }

    pub fn is_event_loop_alive_excluding_immediates(&self) -> bool {
        self.unhandled_error_counter.get() == 0
            && (self.is_uws_loop_active() || self.has_queued_work_excluding_immediates())
    }

    #[unsafe(export_name = "Bun__VM__hasReferencedHandles")]
    extern "C" fn has_referenced_handles(&self) -> bool {
        self.is_uws_loop_active()
    }

    pub fn is_event_loop_alive(&self) -> bool {
        self.is_event_loop_alive_excluding_immediates() || self.has_immediates()
    }

    /// `is_event_loop_alive` for `bun test`, which keeps running after an unhandled error.
    pub(crate) fn is_event_loop_alive_despite_errors(&self) -> bool {
        self.is_uws_loop_active() || self.has_queued_work()
    }

    /// Unlike `is_event_loop_alive`, also counts unref'd handles and timers, since they can still run JS.
    pub fn has_work_left(&self) -> bool {
        self.has_work_left_besides(0)
    }

    /// Whether it would have without `refs` of its keep-alives.
    pub fn has_work_left_besides(&self, refs: u32) -> bool {
        // Must be read before the queues: the waiter thread posts a child's exit, then stops counting the child.
        #[cfg(unix)]
        if bun_spawn::process::WaiterThread::is_watching() {
            return true;
        }
        if self.has_queued_work() {
            return true;
        }
        let timers =
            runtime_hooks().map_or_else(TimersLeft::default, |hooks| (hooks.timers_left)());
        timers.armed
            || self.has_handles(timers.holds_loop_ref, refs)
            || self.has_handles_off_the_loop()
            || crate::cpp::Bun__hasDeferredWorkNotKeepingEventLoopAlive(self.global())
    }

    /// Handles that wake the loop from their own thread: a `Worker`, `fs.watch()`, a napi threadsafe function.
    fn has_handles_off_the_loop(&self) -> bool {
        !self.child_workers.get().is_empty()
            || !self.root_context.owns_nothing_that_runs_script()
            || (self.graph_contexts.get().values().iter())
                .any(|context| !context.owns_nothing_that_runs_script())
    }

    /// `num_polls` also counts plain loop refs, so subtract the entries that can't settle anything a test waits on.
    fn has_handles(&self, timers_hold_loop_ref: bool, refs: u32) -> bool {
        let rare = self.rare_data.get();
        // A `--parallel` worker's IPC group only ever holds the socket to its coordinator.
        #[cfg(not(windows))]
        let has_coordinator = rare.is_some_and(|rare| rare.test_parallel_ipc_group.has_sockets());
        #[cfg(windows)]
        let has_coordinator = rare.is_some_and(|rare| rare.has_test_coordinator_pipe.get());
        // e.g. `process.stdout` on a pipe with nothing left to write.
        #[cfg(not(windows))]
        let disarmed = rare
            .and_then(|rare| rare.file_polls.get())
            .map_or(0, |polls| polls.disarmed_count());
        #[cfg(windows)]
        let disarmed = 0;
        let fires_nothing = i32::from(timers_hold_loop_ref) + i32::from(has_coordinator) + disarmed;
        self.event_loop_handle
            .get()
            .is_some_and(|h| h.poll_count() > fires_nothing + refs as i32)
    }

    pub fn wakeup(&self) {
        self.event_loop().wakeup();
    }

    pub(crate) fn on_quiet_unhandled_rejection_handler(
        this: &VirtualMachine,
        _: &JSGlobalObject,
        _: JSValue,
    ) {
        this.unhandled_error_counter.update(|n| n + 1);
    }

    pub fn unhandled_rejection_scope(&self) -> UnhandledRejectionScope {
        UnhandledRejectionScope {
            on_unhandled_rejection: self.on_unhandled_rejection.get(),
            ctx: self.on_unhandled_rejection_ctx.get(),
            count: self.unhandled_error_counter.get(),
            quiet: self.unhandled_rejections_quiet.get(),
        }
    }

    pub(crate) fn handled_promise(&self, global_object: &JSGlobalObject, promise: JSValue) -> bool {
        if self.is_shutting_down() {
            return true;
        }
        Bun__emitHandledPromiseEvent(global_object, promise)
    }

    pub fn default_on_unhandled_rejection(
        this: &VirtualMachine,
        _: &JSGlobalObject,
        value: JSValue,
    ) {
        // SAFETY: BORROW_PARAM ptr set by caller; outlives this call.
        let list = this
            .on_unhandled_rejection_exception_list
            .get()
            .map(|mut p| unsafe { p.as_mut() });
        this.run_error_handler(value, list);
    }

    #[cold]
    pub fn garbage_collect(&self, sync: bool) -> usize {
        bun_core::Global::mimalloc_cleanup(false);
        let vm = self.global().vm();
        if sync {
            return vm.run_gc(true);
        }
        vm.collect_async(false);
        vm.heap_size()
    }

    /// `Bun.gc(force)` and `gc()`. Whoever asks for a synchronous collection reads the footprint next: what the collection
    /// freed goes back to the OS now, not whenever the allocator's purge delay has passed.
    pub fn garbage_collect_from_js(&self, sync: bool) -> usize {
        let size = self.garbage_collect(sync);
        if sync {
            bun_core::Global::mimalloc_cleanup(true);
        }
        size
    }

    #[inline]
    pub fn auto_garbage_collect(&self) {
        if self.aggressive_garbage_collection.get() != GCLevel::None {
            let _ = self
                .garbage_collect(self.aggressive_garbage_collection.get() == GCLevel::Aggressive);
        }
    }

    /// RAII form of `auto_garbage_collect`: returns a guard that calls
    /// `auto_garbage_collect()` when it goes out of scope.
    #[inline]
    pub fn auto_gc_on_drop(&self) -> AutoGcOnDrop<'_> {
        AutoGcOnDrop { vm: self }
    }

    pub(crate) fn enable_macro_mode(&self) {
        if !self.has_enabled_macro_mode.get() {
            self.has_enabled_macro_mode.set(true);
            self.macro_event_loop.copy_global_from(self);
        }
        self.transpiler.with_mut(|t| {
            t.options.target = bun_ast::Target::BunMacro;
            t.resolver.caches.fs.use_alternate_source_cache = true;
        });
        self.macro_mode.set(true);
        self.event_loop.set(&raw const self.macro_event_loop);
        bun_analytics::features::macros.fetch_add(1, core::sync::atomic::Ordering::Relaxed);
        self.transpiler_store.enabled.set(false);
    }

    pub(crate) fn disable_macro_mode(&self) {
        self.transpiler.with_mut(|t| {
            t.options.target = bun_ast::Target::Bun;
            t.resolver.caches.fs.use_alternate_source_cache = false;
        });
        self.macro_mode.set(false);
        self.event_loop.set(&raw const self.regular_event_loop);
        self.transpiler_store.enabled.set(true);
    }

    pub fn enqueue_task(&self, task: bun_event_loop::Task) {
        self.event_loop().enqueue_task(task);
    }

    pub fn tick(&self) {
        self.event_loop().tick();
    }

    #[inline(always)]
    pub fn drain_microtasks(&self) {
        let _ = self.event_loop().drain_microtasks();
    }

    /// Holds the JSC API lock for the full duration of `f()`.
    pub fn run_with_api_lock<F, R>(&self, f: F) -> R
    where
        F: FnOnce() -> R,
    {
        let _api_lock = self.jsc_vm().get_api_lock();
        f()
    }

    #[cold]
    pub fn run_error_handler(&self, result: JSValue, exception_list: Option<&mut ExceptionList>) {
        if result.is_termination_exception() {
            return;
        }
        // Save/restore `had_errors` around
        // the print, then route the value through `printException` /
        // `printErrorlikeObject` (ConsoleObject formatter). The save/restore
        // has no higher-tier dep, so it lives here unconditionally.
        let _had_errors = self.had_errors.set_for_scope(false);

        // The actual print path needs `ConsoleObject::Formatter` +
        // `ZigException` (high tier). Dispatch through `RuntimeHooks` —
        // mirroring `auto_tick`/`ensure_debugger` — so the error is actually
        // emitted to stderr before callers hard-exit. With no hook installed
        // (low-tier unit tests), fail loudly: PORTING.md §Forbidden bans a
        // silent no-op here since the real path has observable logic.
        if let Some(hooks) = runtime_hooks() {
            (hooks.print_exception)(self, result, exception_list);
        } else {
            // Low-tier fallback (no `bun_runtime` installed — unit tests):
            // we cannot reach `ConsoleObject::Formatter`, so emit a degraded
            // one-line render via the buffered error writer. The full path
            // routes through `printErrorlikeObject`
            // (which formats name/message/stack); the closest we can do here
            // without the high tier is the value's own `toString`.
            let writer = bun_core::Output::error_writer();
            let global = self.global();
            let display = result
                .to_error()
                .unwrap_or(result)
                .to_js_string_view(global)
                .ok();
            match display {
                Some(s) => {
                    let utf8 = s.to_utf8();
                    let _ = writer.write_all(utf8.slice());
                    let _ = writer.write_all(b"\n");
                }
                None => {
                    let _ = writer.write_all(b"[unhandled exception]\n");
                }
            }
            let _ = writer.flush();
        }
    }

    /// Looks up (or
    /// generates) the synthetic `MacroEntryPoint` source for `(entry_path,
    /// function_name, hash)` and evaluates it under the JSC API lock via
    /// [`run_with_api_lock`].
    pub fn load_macro_entry_point(
        &self,
        entry_path: &[u8],
        function_name: &[u8],
        specifier: &[u8],
        hash: i32,
    ) -> crate::CrateResult<&JSInternalPromise> {
        use bun_bundler::entry_points::{Fs, MacroEntryPoint};
        use bun_collections::hash_map::Entry;
        self.macro_entry_points
            .with_mut(|entry_points| -> crate::CrateResult<()> {
                if let Entry::Vacant(v) = entry_points.entry(hash) {
                    let mut ep = Box::new(MacroEntryPoint::default());
                    MacroEntryPoint::generate(
                        &mut ep,
                        &Fs::PathName::init(entry_path),
                        function_name,
                        hash,
                    )?;
                    v.insert(ep);
                }
                Ok(())
            })?;

        let promise = self.run_with_api_lock(|| self._load_macro_entry_point(specifier));
        promise.ok_or(crate::CrateError::JSError)
    }

    pub fn is_watcher_enabled(&self) -> bool {
        self.bun_watcher.get().is_some()
    }

    /// Thin setter so callers don't need `.with` plumbing on the thread-local.
    #[inline]
    pub fn set_is_main_thread_vm(value: bool) {
        IS_MAIN_THREAD_VM.set(value);
    }

    /// The body lives in `bun_runtime` (it constructs `bun.api.Debugger`), so
    /// dispatch through [`RuntimeHooks::ensure_debugger`] like
    /// [`reload_entry_point`] does. No-op when hooks aren't installed (pure
    /// `bun_jsc` unit tests).
    pub fn ensure_debugger(&self, block_until_connected: bool) -> crate::CrateResult<()> {
        if let Some(hooks) = runtime_hooks() {
            (hooks.ensure_debugger)(self, block_until_connected);
        }
        Ok(())
    }

    /// Whether this VM should be destroyed after it exits, even if it is the
    /// main thread's VM. Worker VMs are always destroyed on exit, regardless
    /// of this setting. Setting this to true may expose bugs that would
    /// otherwise only occur using Workers.
    pub(crate) fn should_destruct_main_thread_on_exit(&self) -> bool {
        bun_core::env_var::feature_flag::BUN_DESTRUCT_VM_ON_EXIT::get().unwrap_or(false)
            && !bun_removable_features::is_removed(bun_removable_features::Feature::Worker)
    }

    /// Reports an uncaught error: the listeners get it, and when none of them takes it, the error is
    /// printed and the main run ends with status 1 (node: `TriggerUncaughtException`). Every fold
    /// ends here (`run_callback`, `report_error_or_terminate`, `dispatch::fold`).
    pub fn uncaught_exception(
        &self,
        global_object: &JSGlobalObject,
        err: JSValue,
        is_rejection: bool,
    ) -> bool {
        self.uncaught_exception_impl(global_object, err, is_rejection, Unhandled::Exit)
    }

    /// The report of a caller that goes on when no listener takes the error: `reportError()`, and
    /// the handlers of `Bun.serve` websockets, `Bun.listen`, `Bun.connect`, `Bun.udpSocket` and
    /// `Bun.spawn` ipc. Each call site is counted in
    /// test/internal/source-lints/keep-alive-report.inventory.json.
    pub fn uncaught_exception_keep_alive(
        &self,
        global_object: &JSGlobalObject,
        err: JSValue,
        is_rejection: bool,
    ) -> bool {
        self.uncaught_exception_impl(global_object, err, is_rejection, Unhandled::KeepAlive)
    }

    /// The report of a caller that is in the middle of something it has to finish: a hook that
    /// SQLite calls during a statement. The event loop stops at the end of its turn.
    pub fn uncaught_exception_exit_after_caller(
        &self,
        global_object: &JSGlobalObject,
        err: JSValue,
    ) -> bool {
        self.uncaught_exception_impl(global_object, err, false, Unhandled::ExitAfterCaller)
    }

    fn uncaught_exception_impl(
        &self,
        global_object: &JSGlobalObject,
        err: JSValue,
        is_rejection: bool,
        unhandled: Unhandled,
    ) -> bool {
        let origin = if is_rejection {
            UncaughtExceptionOrigin::Rejection
        } else {
            UncaughtExceptionOrigin::Exception
        };
        self.uncaught_exception_from(global_object, err, origin, unhandled)
    }

    /// Runs script once node:async_hooks tracks resources. For a `*Before` event: whether `TimerAfter` is owed.
    #[inline]
    pub fn emit_async_hooks_event(&self, event: AsyncHooksEvent, value: JSValue) -> bool {
        self.emit_async_hooks_event_with(event, value, JSValue::UNDEFINED) == JSValue::TRUE
    }

    /// Empty if nothing ran.
    #[inline]
    pub fn emit_async_hooks_event_with(
        &self,
        event: AsyncHooksEvent,
        value: JSValue,
        second: JSValue,
    ) -> JSValue {
        if !self.emits_async_hooks_events.get() {
            return JSValue::ZERO;
        }
        crate::cpp::Bun__emitAsyncHooksEvent(self.global(), event as u8, value, second)
    }

    /// `callback`, to call in the resource of `wrap`.
    #[inline]
    pub fn callback_in_async_hooks_wrap(&self, wrap: JSValue, callback: JSValue) -> JSValue {
        let tracked =
            self.emit_async_hooks_event_with(AsyncHooksEvent::WrapCallback, wrap, callback);
        if tracked.is_empty() {
            callback
        } else {
            tracked
        }
    }

    /// The callback to keep for the `*Request` that starts now.
    #[inline]
    pub fn callback_of_async_hooks_request(
        &self,
        request: AsyncHooksEvent,
        callback: JSValue,
    ) -> JSValue {
        let tracked = self.emit_async_hooks_event_with(request, callback, JSValue::UNDEFINED);
        if tracked.is_empty() {
            callback
        } else {
            tracked
        }
    }

    /// Whether a listener, the capture callback or a domain would take an uncaught exception now.
    pub fn has_uncaught_exception_handler(
        &self,
        global_object: &JSGlobalObject,
        at_entry_point: bool,
    ) -> bool {
        Bun__hasUncaughtExceptionHandler(global_object, at_entry_point)
    }

    /// What the entry point itself threw. A CommonJS entry runs synchronously in Node, so its throw
    /// is an uncaughtException; only an ESM entry reports the origin "unhandledRejection".
    pub fn uncaught_exception_of_entry_point(
        &self,
        global_object: &JSGlobalObject,
        err: JSValue,
    ) -> bool {
        if let Some(handled) = self.entry_point_result.throw_was_handled.take() {
            return handled;
        }
        let origin = if self.entry_point_is_commonjs() {
            UncaughtExceptionOrigin::EntryPointException
        } else {
            UncaughtExceptionOrigin::EntryPointRejection
        };
        self.uncaught_exception_from(global_object, err, origin, Unhandled::ExitAfterCaller)
    }

    fn uncaught_exception_from(
        &self,
        global_object: &JSGlobalObject,
        err: JSValue,
        origin: UncaughtExceptionOrigin,
        unhandled: Unhandled,
    ) -> bool {
        // The VM forgets it when a listener runs.
        let thrown = if pretends_to_be_node() {
            Bun__exceptionThatThrew(global_object, err)
        } else {
            err
        };
        self.emit_async_hooks_event(AsyncHooksEvent::UncaughtException, JSValue::UNDEFINED);
        let handled =
            self.report_uncaught_exception_from(global_object, err, thrown, origin, unhandled);
        let event = if handled {
            AsyncHooksEvent::UncaughtExceptionHandled
        } else {
            AsyncHooksEvent::UncaughtExceptionUnhandled
        };
        self.emit_async_hooks_event(event, JSValue::UNDEFINED);
        handled
    }

    fn report_uncaught_exception_from(
        &self,
        global_object: &JSGlobalObject,
        err: JSValue,
        thrown: JSValue,
        origin: UncaughtExceptionOrigin,
        unhandled: Unhandled,
    ) -> bool {
        let is_rejection = matches!(
            origin,
            UncaughtExceptionOrigin::Rejection | UncaughtExceptionOrigin::EntryPointRejection
        );
        // What a domain's handler or the capture callback threw in a worker, in place of `err`.
        let mut substitute = JSValue::ZERO;
        // A VM that has stopped (or is being torn down) has nobody to report to; and what a caller took
        // to be an error may be its termination.
        if self.is_shutting_down() || !self.script_allowed() || err.is_termination_exception() {
            return true;
        }

        // An exception thrown by a Bun.ModuleGraph's module code is that graph's to
        // handle, ahead of the test runner and the thread-wide path. (A rejection
        // re-entering here under --unhandled-rejections=strict/throw was already judged.)
        if !is_rejection && Bun__ModuleGraph__handleUncaughtException(global_object, err) {
            return true;
        }

        if isBunTest.load(core::sync::atomic::Ordering::Relaxed) {
            // What a listener throws comes back here, and is the runner's.
            // A `node:repl` server reports what the code typed into it throws.
            if (self.is_running_vitest_entry.get()
                || (!is_rejection && Bun__hasAuxiliaryCaptureCallbacks(global_object)))
                && !self.is_handling_uncaught_exception.get()
            {
                let _handling = self.is_handling_uncaught_exception.raise_for_scope();
                let handled = Bun__handleUncaughtException(
                    global_object,
                    err.to_error().unwrap_or(err),
                    origin as c_int,
                    &mut substitute,
                ) > 0;
                if handled {
                    return true;
                }
            }
            self.unhandled_error_counter.update(|n| n + 1);
            (self.on_unhandled_rejection.get())(self, global_object, err);
            return true;
        }

        let hooks = runtime_hooks().expect("RuntimeHooks not installed");
        if self.is_handling_uncaught_exception.get() {
            if !self.is_main_thread() {
                // node parity: a throw inside the uncaughtException handler in a
                // worker exits the worker with code 1 (not the main-thread fatal
                // code 7). Report it to the parent + arm termination via the
                // normal path; process_exit() RETURNS on a worker, so the
                // main-thread process_exit(7)+panic below would crash.
                self.exit_handler.exit_code.set(1);
                (self.on_unhandled_rejection.get())(self, global_object, err);
                return false;
            }
            // Node drops what a listener of 'exit' throws on the way out.
            if self.exits_like_node.get() {
                return true;
            }
            self.run_error_handler(err, None);
            if pretends_to_be_node() {
                Self::print_version_after_fatal_report();
            }
            (hooks.process_exit)(global_object, 7);
            panic!("Uncaught exception while handling uncaught exception");
        }
        // Held across `on_unhandled_rejection`: a handler that throws there exits with code 7.
        let handling = self.is_handling_uncaught_exception.raise_for_scope();
        let handled = Bun__handleUncaughtException(
            global_object,
            err.to_error().unwrap_or(err),
            origin as c_int,
            &mut substitute,
        ) > 0;
        let (err, thrown) = if substitute.is_empty() {
            (err, thrown)
        } else {
            (substitute, substitute)
        };
        if handled && origin == UncaughtExceptionOrigin::Exception {
            self.event_loop().defer_checkpoint();
        }
        if !handled {
            // `beforeExit` has already been dispatched, so the run is winding
            // down and there is no loop turn left to defer to: print the error
            // and exit, like node's fatal-exception path. Main thread only:
            // process_exit() RETURNS on a worker, so the panic would fire; a
            // worker falls through and exits 1 below (e.g. a beforeExit throw).
            // `--hot` and `--watch` stay to wait for the next save.
            if self.exit_on_uncaught_exception.get()
                && self.is_main_thread()
                && !self.is_watcher_enabled()
            {
                self.run_error_handler(err, None);
                if pretends_to_be_node() {
                    Self::print_version_after_fatal_report();
                }
                // `process_exit` emits `exit`, re-entering here if a listener
                // throws. No handler is running, so drop the recursion guard or
                // that re-entry exits 7 ("handler threw") instead of 1.
                drop(handling);
                (hooks.process_exit)(global_object, 1);
                panic!("made it past process.exit()");
            }
            self.reports_rejection.set(is_rejection);
            let is_of_entry_point = matches!(
                origin,
                UncaughtExceptionOrigin::EntryPointException
                    | UncaughtExceptionOrigin::EntryPointRejection
            );
            if (unhandled == Unhandled::Exit || is_of_entry_point)
                && self.uncaught_exception_exits_like_node()
            {
                self.exit_like_node(global_object, err, thrown);
            }
            if unhandled == Unhandled::Exit && self.unhandled_report_ends_the_run() {
                self.print_fatal_report(global_object, err);
                drop(handling);
                self.exit_after_fatal_report(global_object);
            }
            if !self.run_goes_on_after_report(unhandled) {
                self.unhandled_error_counter.update(|n| n + 1);
            }
            self.exit_handler.exit_code.set(1);
            (self.on_unhandled_rejection.get())(self, global_object, err);
        }
        handled
    }

    /// Only the VM of the main run ends the process. The field, not `is_main_thread()`: a macro VM
    /// on the bundler thread and the debugger's VM have no worker either.
    fn unhandled_report_ends_the_run(&self) -> bool {
        !self.suppress_fatal_uncaught.get()
            && !self.unhandled_rejections_quiet.get()
            && self.is_main_thread.get()
            && self.hot_reload.get() == HotReload::None
    }

    pub fn uncaught_exception_exits_like_node(&self) -> bool {
        pretends_to_be_node() && self.unhandled_report_ends_the_run()
    }

    /// `unhandled_error_counter` says that the run ended on an error: the loop stops and
    /// 'beforeExit' is skipped. A report that the main run goes on after does not count.
    fn run_goes_on_after_report(&self, unhandled: Unhandled) -> bool {
        (unhandled == Unhandled::KeepAlive || self.suppress_fatal_uncaught.get())
            && self.is_main_thread.get()
            && self.hot_reload.get() == HotReload::None
    }

    fn print_fatal_report(&self, global_object: &JSGlobalObject, err: JSValue) {
        self.unhandled_error_counter.update(|n| n + 1);
        self.exit_handler.exit_code.set(1);
        (self.on_unhandled_rejection.get())(self, global_object, err);
        Self::print_version_after_fatal_report();
    }

    /// The listeners of 'exit' run before the report, and can change the exit code.
    #[cold]
    #[inline(never)]
    fn exit_like_node(&self, global_object: &JSGlobalObject, err: JSValue, thrown: JSValue) -> ! {
        bun_removable_features::removable_definition!(Tools, Self::exit_like_node);
        let hooks = runtime_hooks().expect("RuntimeHooks not installed");
        let location =
            Bun__locateFatalException(global_object, thrown, self.reports_rejection.get());
        self.unhandled_error_counter.update(|n| n + 1);
        self.exit_handler.exit_code.set(1);
        self.exits_like_node.set(true);
        ExitHandler::dispatch_on_exit(self);
        Bun__printFatalException(global_object, err, location);
        Self::print_version_after_fatal_report();
        (hooks.process_exit)(global_object, self.exit_handler.exit_code.get());
        panic!("made it past process.exit()");
    }

    /// Prints `err` the way `node` does. `false` if it could not.
    #[inline(never)]
    pub fn print_error_like_node(&self, err: JSValue) -> bool {
        bun_removable_features::removable_definition!(Tools, Self::print_error_like_node);
        let global = self.global();
        let location = Bun__locateFatalException(global, err, self.reports_rejection.get());
        Bun__printFatalException(global, err, location)
    }

    pub fn print_version_after_fatal_report() {
        use bun_options_types::node_module_flags::NO_EXTRA_INFO_ON_FATAL_EXCEPTION;
        if pretends_to_be_node() {
            if !NO_EXTRA_INFO_ON_FATAL_EXCEPTION.load(core::sync::atomic::Ordering::Relaxed) {
                bun_core::pretty_errorln!(
                    "\nNode.js v{}",
                    bun_core::Environment::REPORTED_NODEJS_VERSION
                );
            }
            return;
        }
        bun_sourcemap::SavedSourceMap::MissingSourceMapNoteInfo::print();
        bun_core::pretty_errorln!(
            "<r>\n<d>{}<r>",
            bun_core::Global::unhandled_error_bun_version_string,
        );
    }

    /// Only 'exit' listeners run after it.
    fn exit_after_fatal_report(&self, global_object: &JSGlobalObject) -> ! {
        let hooks = runtime_hooks().expect("RuntimeHooks not installed");
        self.exit_on_uncaught_exception.set(true);
        (hooks.process_exit)(global_object, 1);
        panic!("made it past process.exit()");
    }

    pub fn hot_map(&self) -> Option<&crate::rare_data::HotMap> {
        if self.hot_reload.get() != HotReload::Hot {
            return None;
        }
        Some(self.rare_data().hot_map())
    }

    pub fn on_before_exit(&self) {
        // Node only emits 'beforeExit' on a natural drain; a fatal uncaught
        // exception that brought us here is an implicit process.exit(1). Arm
        // the hard-exit flag ourselves since we're skipping the dispatch that
        // would have set it, so a throw from an 'exit' listener still stops
        // subsequent listeners.
        if self.unhandled_error_counter.get() > 0 || self.hot_run_failed.get() {
            self.exit_on_uncaught_exception.set(true);
            return;
        }
        ExitHandler::dispatch_on_before_exit(self);
        let mut dispatch = false;
        loop {
            while self.is_event_loop_alive() {
                // A stop requested meanwhile (worker.terminate(), or process.exit()
                // from a listener) ends the drain, as it ends the worker's main
                // loop: what is still in flight is cancelled by teardown, and its
                // completions would no longer be delivered to release the loop.
                if !self.script_allowed() {
                    return;
                }
                self.tick();
                if !self.script_allowed() {
                    return;
                }
                self.auto_tick_active();
                dispatch = true;
            }

            // Same guards as on entry: a fatal throw or a stop requested during
            // the inner drain must not re-dispatch. The main-thread case already
            // hard-exits via `exit_on_uncaught_exception`; this covers workers.
            if dispatch && self.unhandled_error_counter.get() == 0 && self.script_allowed() {
                ExitHandler::dispatch_on_before_exit(self);
                dispatch = false;

                if self.is_event_loop_alive() {
                    continue;
                }
            }

            break;
        }
    }

    /// Writes each configured profile once. The sampling report is written first because
    /// `stopCPUProfiler` clears its traces.
    pub fn write_profiles(&self) {
        if let Some(directory) = self.sampling_profiler_directory.take() {
            if let Err(e) =
                crate::bun_cpu_profiler::write_sampling_profiler_report(self.jsc_vm(), &directory)
            {
                bun_core::Output::err(
                    <&'static str>::from(e),
                    "Failed to write sampling profiler report",
                    (),
                );
            }
        }
        let thread_id = (self.worker_ref()).map_or(0, |worker| worker.execution_context_id() - 1);
        if let Some(config) = self.cpu_profiler_config.take() {
            if let Err(e) =
                crate::bun_cpu_profiler::stop_and_write_profile(self.jsc_vm(), &config, thread_id)
            {
                bun_core::Output::err(<&'static str>::from(e), "Failed to write CPU profile", ());
            }
        }
        if let Some(config) = self.heap_profiler_config.take() {
            if let Err(e) = crate::bun_heap_profiler::generate_and_write_profile(
                self.jsc_vm(),
                &config,
                thread_id,
            ) {
                bun_core::Output::err(e, "Failed to write heap profile", ());
            }
        }
    }

    /// From here on, what runs has the control flow of its source.
    #[unsafe(export_name = "Bun__VM__startV8Coverage")]
    extern "C" fn start_v8_coverage(&self) {
        self.collects_v8_coverage.set(true);
        V8_COVERAGE_WAS_STARTED.store(true, core::sync::atomic::Ordering::Relaxed);
        crate::runtime_transpiler_cache::IS_DISABLED
            .store(true, core::sync::atomic::Ordering::Relaxed);
        self.transpiler.with_mut(|transpiler| {
            let options = &mut transpiler.options;
            options.code_coverage = true;
            options.minify_syntax = false;
            options.inlining = false;
            options.tree_shaking = false;
            options.dead_code_elimination = false;
        });
    }

    fn end_v8_coverage(&self) {
        if self.script_allowed() && self.collects_v8_coverage.take() {
            crate::cpp::Bun__endV8Coverage(self.global());
        }
    }

    pub fn on_exit(&self) {
        // Decide once whether the exit sequence may run script. It can be
        // entered with an exception pending: `process.exit()` from inside a
        // throwing/catching callback (an ordinary exception — cleared here, as
        // Node's EmitProcessExit does under a TryCatch), or after
        // `worker.terminate()` / a termination request (script must not run at
        // all: no 'exit' handlers or close events for a forcefully terminated
        // worker, matching Node and WebCore's terminate()).
        {
            unsafe extern "C" {
                safe fn Bun__GlobalObject__clearExceptionsForExit(global: &JSGlobalObject);
            }
            Bun__GlobalObject__clearExceptionsForExit(self.global());
            // A worker stopped by its parent (worker.terminate()) runs no exit
            // handlers. A worker exiting on its own — process.exit(), or an
            // uncaught exception — does, even though Bun stops its script with
            // the same trap.
            if self.worker_ref().is_some_and(|w| w.stopped_by_parent()) {
                self.forbid_script();
            }
        }

        self.reach_milestone(Milestone::LoopExit);
        if self.is_main_thread.get() {
            bun_watcher::dependencies::notify(bun_watcher::dependencies::Notice::Ending);
        }

        // Write profiles before any shutdown begins.
        self.write_profiles();

        ExitHandler::dispatch_on_exit(self);
        self.end_v8_coverage();

        crate::debugger::wait_for_debugger_to_disconnect(self);

        // process.exit() never reaches drain_microtasks; flush AutoFlusher sinks here.
        if !self.is_inside_deferred_task_queue.get() {
            let _inside = self.is_inside_deferred_task_queue.raise_for_scope();
            self.event_loop().deferred_tasks.run();
        }

        // The loop won't tick again, so flush now.
        uws::Loop::get().flush_pending_writes();

        if self.is_main_thread.get() {
            unsafe extern "C" {
                safe fn Bun__ProcessTimeout__willExit();
            }
            Bun__ProcessTimeout__willExit();
        }

        self.is_shutting_down.set(true);

        // Node's FreeEnvironment sets `is_stopping` before `RunCleanup`: the
        // Node-API env teardown below refuses every `NAPI_PREAMBLE` call.
        self.handle.stop();

        if self.exit_tears_down_napi_envs() {
            self.run_cleanup_hooks();
        }
        self.has_run_cleanup_hooks.set(true);

        // Persist the Node compile cache (NODE_COMPILE_CACHE /
        // module.enableCompileCache()) after user exit handlers ran.
        if self.is_main_thread() {
            crate::node_compile_cache::persist_at_exit();
            crate::bytecode_order_recorder::write_at_exit(self, standalone_module_graph());
        }
    }

    /// Whether `on_exit()` runs `RareData::cleanup_hooks`, i.e. `NapiEnv::cleanup` for
    /// each addon. Node does this when it frees an environment: a worker's on any exit,
    /// the main thread's only once its loop ran dry (`process.exit()` and a fatal error
    /// call `exit()` instead). `BUN_DESTRUCT_VM_ON_EXIT` destroys the main thread's VM
    /// like a worker's, and that teardown expects the envs to be gone, so it tears them
    /// down on every exit too.
    fn exit_tears_down_napi_envs(&self) -> bool {
        !self.is_main_thread()
            || !self.exit_handler.requested.get()
            || self.should_destruct_main_thread_on_exit()
    }

    /// Drains `RareData::cleanup_hooks`, repeating while the hooks push more (an env's
    /// cleanup defers finalizers onto this list once shutdown has begun). The `Vec` is
    /// taken out of `rare_data` before the hooks run: they re-enter the VM.
    fn run_cleanup_hooks(&self) {
        loop {
            let hooks = match self.rare_data.get() {
                Some(rare) if !rare.cleanup_hooks.get().is_empty() => rare.cleanup_hooks.take(),
                _ => break,
            };
            for hook in hooks {
                // SAFETY: `push_cleanup_hook`'s contract, and the list no longer has it.
                unsafe { (hook.func)(hook.ctx) };
                // A hook's C signature returns nothing, so one that entered JS
                // (an addon finalizer) leaves what it threw pending: fold it here,
                // this loop being its dispatcher.
                let global = self.global();
                if global.has_exception() {
                    let _ = crate::task::report_error_or_terminate(global, crate::JsError::Thrown);
                }
            }
        }
    }

    pub fn global_exit(&self) -> ! {
        debug_assert!(self.is_shutting_down());
        // FIXME: we should be doing this, but we're not, but unfortunately
        // doing it causes like 50+ tests to break
        // self.event_loop().tick();

        if !self.should_destruct_main_thread_on_exit() {
            if pretends_to_be_node() && !self.child_workers.get().is_empty() {
                self.forbid_script();
                crate::web_worker::stop_and_join_child_workers(self.child_workers.take());
            }
            self.close_sqlite_databases_for_exit();
            bun_core::Global::exit(u32::from(self.exit_handler.exit_code.get()))
        }
        let this = Self::get_mut_ptr();
        // SAFETY: main-thread VM on the main thread; exit handlers have run.
        let can_drop = unsafe { self.teardown(Teardown::MainThreadExit) };
        let exit_code = self.exit_handler.exit_code.get();
        if can_drop {
            // SAFETY: no frame of this thread resumes. The allocation stays for signal handlers.
            unsafe { core::ptr::drop_in_place(this) };
        }
        bun_core::Global::exit(u32::from(exit_code))
    }

    /// Ends this thread's VM, which is not the main thread's: its exit handlers,
    /// [`teardown`](Self::teardown), and the storage `init` put on the global heap.
    /// Returns its exit code.
    ///
    /// # Safety
    /// `this` is this thread's VM, which nothing else can reach; this thread abandons its API lock.
    pub unsafe fn exit_and_free(this: *mut Self) -> u8 {
        // SAFETY: fn contract.
        let vm = unsafe { &*this };
        vm.is_shutting_down.set(true);
        vm.on_exit();
        let exit_code = vm.exit_handler.exit_code.get();
        // SAFETY: fn contract; `init` boxed it.
        unsafe {
            vm.teardown(Teardown::Worker);
            bun_core::heap::destroy(this);
        }
        VM.set(None);
        exit_code
    }

    /// Checkpoint + close the sqlite connections *this* VM opened, while it is
    /// alive and no user script will touch them again. Never another VM's: a
    /// worker still running when the main thread exits without joining it owns
    /// live objects on another thread; its WAL is recovered on next open, as
    /// after any abrupt exit (and as in Node).
    fn close_sqlite_databases_for_exit(&self) {
        bun_removable_features::call_removable!(
            Sqlite,
            ReturnDefault,
            Bun__closeAllSQLiteDatabasesForTermination,
            self.global()
        );
        bun_removable_features::call_removable!(
            Sqlite,
            ReturnDefault,
            Bun__closeAllNodeSqliteDatabasesForTermination,
            self.global()
        );
    }

    /// Tear down this thread's VM: the one sequence both a finished worker
    /// thread and the exiting main thread (under `BUN_DESTRUCT_VM_ON_EXIT`) run.
    /// The exit handlers ran before this (`on_exit`); nothing below enters script.
    ///
    ///  A. stop — script forbidden (microtasks/modules cleared, termination
    ///     requested), WebCore stop phase (child workers asked to terminate;
    ///     ports/channels/WebSockets closed without events; listeners stripped),
    ///     everything registered as stoppable closed natively (servers,
    ///     listeners, sockets, watchers, subprocess/pipe/tty handles, in-flight
    ///     fetch/S3/Bun.build aborted or cancelled), socket groups and the DNS
    ///     channel closed.
    ///  B. release — OS-level cron calls, memory pressure watch,
    ///     user and GC-controller timers cancelled; child
    ///     workers joined; this VM's sqlite connections closed; **the wait**:
    ///     every ticket held off-thread comes back while queued work is
    ///     released without running; the handle closes; main: HTTP thread
    ///     parked; RareData's JS handles released.
    ///  C. JSC VM destroyed (finalizers close what only they own; JSC's RunLoop
    ///     timers ride the timer heap until ~VM returns); sockets they closed
    ///     drained.
    ///  D. worker: keep-alive delta folded, uSockets loop freed (Windows: once
    ///     writes to synchronous pipes have ended). Main proceeds to process
    ///     exit instead.
    /// Returns whether the VM can be dropped, which a worker's always can.
    ///
    /// # Safety
    /// `self` is this thread's VM and no other thread can reach it any more
    /// (worker: its handle unpublished); `is_shutting_down` is set and
    /// the exit handlers have run.
    unsafe fn teardown(&self, kind: Teardown) -> bool {
        let hooks = runtime_hooks();

        // ---- A. no more script; stop phase ------------------------------------
        // The user's last word was the exit handlers (`on_exit`, before this).
        // Everything below closes natively and dispatches nothing into JS —
        // Node runs its environment cleanup under a DisallowJavascriptExecution
        // scope, WebCore's ActiveDOMObject::stop() runs no script — so no
        // 'close'/'error' handler runs after 'exit', and nothing can reopen what
        // a sweep just closed.
        self.forbid_script();
        #[cfg(windows)]
        if matches!(kind, Teardown::Worker) {
            self.uws_loop().port().set_thread_exiting();
        }
        Zig__GlobalObject__prepareForDestruction(self.global());
        // SAFETY: fn contract.
        unsafe {
            let _ = self.stop_phase_sweep(kind);
            let second = self.stop_phase_sweep(kind);
            debug_assert!(
                second == SweepResult::Idle,
                "a native close path registered a stoppable resource during teardown"
            );
        }
        teardown_log!("teardown: stopped");

        // ---- B. release ------------------------------------------------------
        if let Some(hooks) = hooks {
            (hooks.stop_watches_for_vm_teardown)();
            // Drop every TimeoutObject/ImmediateObject's heap node, JS pin and
            // loop ref while runtime state and the JSC heap are alive. The heap itself
            // stays up: JSC's own RunLoop timers
            // — GC activity callbacks, sweeper, deferred work — are WTFTimers on
            // this heap and keep being scheduled until ~VM returns.
            (hooks.cancel_timers)(self, None);
            // And unlink every other kind of EventLoopTimer (socket timeouts,
            // reconnect/lifetime timers, schedulers): their owners stay valid
            // and find them CANCELLED, but nothing fires again even where the
            // loop still turns (JSC's timers).
            // SAFETY: fn contract.
            unsafe { (hooks.disarm_all_timers_for_vm_teardown)() };
        }
        self.gc_controller.disabled.set(true);
        crate::web_worker::join_child_workers(self.child_workers.take());
        // Children have closed their own; now this VM's sqlite connections
        // checkpoint and close, before finalizers could.
        self.close_sqlite_databases_for_exit();
        // The one place the invariant is enforced: nothing below runs until
        // everything that left this thread (pool jobs, fetches, C++
        // work-queue tasks, child threads) has come back. Whatever arrives
        // meanwhile — and whatever was already queued — is released here, on
        // this thread with the heap alive, never run.
        teardown_log!(
            "teardown: waiting for {} ticket(s) held off-thread",
            self.handle.tickets_outstanding()
        );
        // A released completion can be a native continuation that opens
        // something new (a multipart upload's next part); sweep again so it is
        // cancelled rather than waited out.
        self.handle.close_and_wait(|| {
            self.release_queued_work();
            // SAFETY: fn contract.
            let _ = unsafe { self.stop_phase_sweep(kind) };
        });
        // Node-API finalizers that `NapiEnv::cleanup` held back for an `execute()` on the pool.
        if let Some(rare) = self.rare_data.get() {
            let held_back = rare.cleanup_hooks_after_teardown_wait.take();
            rare.cleanup_hooks.with_mut(|hooks| hooks.extend(held_back));
        }
        self.run_cleanup_hooks();
        self.stop_watcher();
        // The exiting main thread now parks the process-wide HTTP thread —
        // after the children it also served are joined and this VM's own
        // requests are back — so it cannot touch what process exit frees. If
        // it does not acknowledge (≤1 s), leave the rest to process exit.
        if matches!(kind, Teardown::MainThreadExit) && !bun_http::shutdown_for_exit() {
            teardown_log!("teardown: HTTP thread unresponsive; skipping to process exit");
            return false;
        }
        if let Some(rare) = self.rare_data.get() {
            rare.release_js_handles();
        }
        teardown_log!("teardown: script forbidden, resources cancelled, off-thread work back");

        // ---- C. JSC VM -------------------------------------------------------
        // Windows can still wait in D.
        #[cfg(not(windows))]
        if let Some(worker) = self.worker_ref() {
            worker.will_wait_for_nothing_more();
        }
        self.regular_event_loop.release_without_global();
        self.macro_event_loop.release_without_global();
        match kind {
            Teardown::Worker => WebWorker__teardownJSCVM(self.global()),
            Teardown::MainThreadExit => {
                Zig__GlobalObject__destructOnExit(self.global());
                VMHolder::set_cached_global_object(Some(core::ptr::null_mut()));
            }
        }
        // Finalizers just closed the sockets only they owned; `us_socket_close`
        // queues onto `loop->data.closed_head`, normally freed on the next tick.
        // SAFETY: teardown holds no socket, and does not return to an event that called `process.exit()`.
        unsafe { uws::us_internal_free_closed_sockets(self.uws_loop()) };
        teardown_log!("teardown: JSC VM destroyed");

        // ---- D. loops (worker; main exits the process instead) ----------------
        if matches!(kind, Teardown::Worker) {
            // Whatever B/C unref'd through the concurrent counter, folded now.
            self.event_loop().apply_concurrent_ref_delta();
            if let Some(rare) = self.rare_data.get() {
                rare.detach_socket_groups_from_loop();
            }
            let uws_loop = self.uws_loop();
            uws_loop.internal_loop_data.jsc_vm.set(core::ptr::null());
            // SAFETY: what was on the loop has been closed, and the thread only frees from here on.
            unsafe { bun_uws::free_thread_loop() };
            teardown_log!("teardown: loops closed");
        }
        true
    }
}

/// Runs only after [`teardown`](VirtualMachine::teardown).
impl Drop for VirtualMachine {
    /// First drops what calls `VirtualMachine::get()` when dropped.
    fn drop(&mut self) {
        debug_assert!(self.regular_event_loop.is_drained() && self.macro_event_loop.is_drained());
        // These `Process`es and `FileSink`s hold slots of `rare_data.file_polls`.
        self.auto_killer.clear();
        drop(self.test_isolation_state.at_retirement.take());
        drop(self.rare_data.take());
        if let Some(hooks) = runtime_hooks() {
            let state = self.runtime_state.replace(core::ptr::null_mut());
            // SAFETY: what `init_runtime_state` returned, on the thread it ran on.
            unsafe { (hooks.deinit_runtime_state)(state) };
        }
    }
}

impl VirtualMachine {
    /// One stop-phase sweep: armed handles (servers, listeners, watchers,
    /// duplex/named-pipe sockets, resolvers), a worker's pipes, consoles and
    /// files on Windows, every socket group, the VM-global dns client. Reports whether
    /// it found anything.
    ///
    /// # Safety
    /// As [`teardown`](Self::teardown): sole owner on the owning thread, heap alive.
    unsafe fn stop_phase_sweep(&self, kind: Teardown) -> SweepResult {
        let hooks = runtime_hooks();
        let mut result = SweepResult::Idle;
        // Pool jobs parked on something external (a pipe that never becomes
        // readable): their completions then arrive through the wait.
        self.jobs.get().cancel_all();
        result = result.and(match hooks {
            // SAFETY: fn contract.
            Some(hooks) => unsafe { (hooks.stop_active_handles_for_vm_teardown)(self) },
            None => self.stop_context_handles(crate::StopReason::VmTeardown),
        });
        // The exiting main thread leaves its pipes, consoles and files for the OS to close.
        #[cfg(windows)]
        if matches!(kind, Teardown::Worker) {
            self.uws_loop().port().stop_exit_handlers();
        }
        let _ = kind;
        if self.rare_data.get().is_some() {
            result = result.and(RareData::close_all_socket_groups(self));
        }
        if let Some(hooks) = hooks {
            result = result.and((hooks.stop_dns_for_vm_teardown)());
        }
        result
    }

    /// Release — never run — everything queued on both event loops (tasks,
    /// concurrent tasks, pending immediates) while the JSC heap and this
    /// thread's loop are alive: their JS handles and keep-alives drop now. The
    /// macro loop is only ever ticked explicitly, so whatever a macro queued on
    /// it is still there. Teardown phase B.
    fn release_queued_work(&self) {
        self.regular_event_loop.release_queued_tasks();
        self.macro_event_loop.release_queued_tasks();
        self.transpiler_store.release_queued_jobs_for_teardown();
    }
}

/// [`VirtualMachine::stop_graph_context_again`]'s task for a `Bun.ModuleGraph` context.
pub struct GraphContextStopAgain;

impl bun_event_loop::Taskable for GraphContextStopAgain {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::GraphContextStopAgain;
    type Payload = crate::ContextId;
    fn release_unrun(_: crate::ContextId) {}
    /// Enters no context.
    fn context(_: &crate::ContextId) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl GraphContextStopAgain {
    pub fn run(vm: &VirtualMachine, id: crate::ContextId) {
        if let Some(context) = vm.graph_context(id).map(NonNull::from) {
            // SAFETY: registered ⇒ not freed.
            let _ = unsafe { vm.stop_graph_context(context, crate::StopReason::Disposed) };
        }
    }
}

/// [`VirtualMachine::stop_graph_context_again`]'s task for the dead context.
pub struct DeadContextStopAgain;

impl bun_event_loop::Taskable for DeadContextStopAgain {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::DeadContextStopAgain;
    type Payload = ();
    fn release_unrun((): ()) {}
    /// Enters no context.
    fn context((): &()) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl DeadContextStopAgain {
    pub fn run(vm: &VirtualMachine) {
        let _ = vm.dead_context.stop(crate::StopReason::Disposed);
        if let Some(hooks) = runtime_hooks() {
            (hooks.cancel_timers)(vm, Some(&vm.dead_context));
        }
    }
}

/// [`VirtualMachine::release_graph_context`]'s task.
pub struct GraphContextStopAndFree(crate::ContextId);

impl bun_event_loop::Taskable for GraphContextStopAndFree {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::GraphContextStopAndFree;
    type Payload = Self;
    /// Still registered: dropped with the VM.
    fn release_unrun(_: Self) {}
    /// Enters no context.
    fn context(_: &Self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl GraphContextStopAndFree {
    /// # Safety
    /// Nothing borrows the context.
    pub unsafe fn run(self, vm: &VirtualMachine) {
        GraphContextStopAgain::run(vm, self.0);
        // SAFETY: it has stopped, and fn contract.
        unsafe { vm.free_graph_context(self.0) };
    }
}

/// Which exit funnel is running [`VirtualMachine::teardown`].
#[derive(Clone, Copy, PartialEq, Eq)]
enum Teardown {
    Worker,
    MainThreadExit,
}

/// What one stop-phase sweep found (see `VirtualMachine::stop_phase_sweep`).
#[derive(Clone, Copy, PartialEq, Eq)]
#[must_use]
pub enum SweepResult {
    /// Nothing was registered / open / pending; the sweep did no work.
    Idle,
    /// The sweep stopped or closed at least one thing (whose close handlers may
    /// have opened something else).
    Stopped,
}

impl SweepResult {
    pub fn and(self, other: SweepResult) -> SweepResult {
        if self == SweepResult::Stopped || other == SweepResult::Stopped {
            SweepResult::Stopped
        } else {
            SweepResult::Idle
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// §Dispatch — `bun_runtime` vtable.
//
// `init` / `load_entry_point` / the `bun -e` path reach into types that live
// in the higher-tier `bun_runtime` crate (`timer::All`, …). Per PORTING.md
// §Dispatch (cold-path), the low tier defines a manual vtable; `bun_runtime`
// defines the `#[no_mangle]` static `__BUN_RUNTIME_HOOKS`. The fn-ptr
// indirection at every call site below is acceptable — each does
// real work (I/O, JS callback, allocation).
// ──────────────────────────────────────────────────────────────────────────

/// Opaque per-VM state owned by `bun_runtime` (Timer::All, NodeFS, Body hive
/// allocator, …). Stored as `*mut c_void` in `VirtualMachine`; the high tier
/// casts back on the other side of each hook.
pub type RuntimeState = *mut c_void;

/// Runtime flags a Worker's `execArgv` can set.
pub struct WorkerExecArgvFlags {
    pub cpu_profiler: Option<crate::bun_cpu_profiler::CPUProfilerConfig>,
    pub heap_profiler: Option<crate::bun_heap_profiler::HeapProfilerConfig>,
    /// `!--no-addons`
    pub allow_addons: bool,
    /// `!--no-ffi-cc`
    pub allow_ffi_cc: bool,
    /// `--enable-source-maps`
    pub enable_source_maps: bool,
    /// Where a flag is that is the process's, which a Worker cannot be given
    /// (`ERR_WORKER_INVALID_EXEC_ARGV`): `--disallow-code-generation-from-strings`.
    pub invalid: Option<usize>,
}

#[derive(Copy, Clone, Default)]
pub struct TimersLeft {
    /// A real-clock timer is armed, not counting `Tag::is_housekeeping` ones.
    pub armed: bool,
    /// All ref'd JS timers share one loop ref, including fake ones that nothing fires.
    pub holds_loop_ref: bool,
}

/// Which of its timers a `--hot` run takes with it.
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum CancelHotRunTimers {
    None,
    /// A `setTimeout` may be the next step of an earlier run's loop.
    Intervals,
    All,
}

/// What to load once the preloads have loaded.
#[derive(Clone, Copy)]
pub enum AfterPreloads {
    Main,
    TestFile,
    Nothing,
}

impl AfterPreloads {
    /// In the order of the discriminants.
    pub const ALL: [Self; 3] = [Self::Main, Self::TestFile, Self::Nothing];
}

pub struct RuntimeHooks {
    /// `bun.api.Timer.All.init()` + `Body.Value.HiveAllocator.init()` +
    /// `configureDebugger()` — everything `init()` does that names a
    /// `bun_runtime` type. Called once, before the global object exists.
    pub init_runtime_state: fn(vm: &VirtualMachine, opts: &InitOptions) -> RuntimeState,
    /// Frees what `init_runtime_state` returned and clears the high tier's thread-local.
    pub deinit_runtime_state: unsafe fn(state: RuntimeState),
    /// Starts the `--preload` scripts. The promise covers them and `then`.
    pub load_preloads:
        fn(vm: &VirtualMachine, then: AfterPreloads) -> crate::CrateResult<&JSInternalPromise>,
    /// `ensureDebugger(block_until_connected)` — no-op when no debugger.
    pub ensure_debugger: fn(vm: &VirtualMachine, block_until_connected: bool),
    /// `eventLoop().autoTick()` — needs `Timer::All` for the timeout calc.
    /// Hoisted here so `event_loop.rs` doesn't need its own hook table.
    pub auto_tick: fn(vm: &VirtualMachine),
    /// `eventLoop().autoTickActive()` — like `auto_tick` but only sleeps in
    /// the uSockets loop while it has active handles.
    /// Separate slot because the body skips `runImminentGCTimer` /
    /// `handleRejectedPromises` and falls through to `tickWithoutIdle` when
    /// idle — folding it into `auto_tick` would change shutdown semantics.
    pub auto_tick_active: fn(vm: &VirtualMachine),
    /// Runs the next `bun test` test or hook. See [`VirtualMachine::has_pending_test_step`].
    pub run_pending_test_step: fn(global: &JSGlobalObject),
    /// `printException` / `printErrorlikeObject` — formats `value` (or its
    /// wrapped `JSC::Exception`) to stderr via `ConsoleObject::Formatter`.
    /// High tier
    /// owns the formatter; low tier dispatches here from
    /// [`VirtualMachine::run_error_handler`].
    pub print_exception:
        fn(vm: &VirtualMachine, value: JSValue, exception_list: Option<&mut ExceptionList>),
    /// `vm.timer.insert(&event_loop_timer)` — `Timer::All` lives in
    /// `bun_runtime::RuntimeState` (b2-cycle); low-tier callers
    /// (`AbortSignal::Timeout`) reach it through this slot.
    pub timer_insert: unsafe fn(
        vm: &VirtualMachine,
        timer: *const bun_event_loop::EventLoopTimer::EventLoopTimer,
    ),
    /// `FakeTimers::min_delay_ms()` of the calling thread's VM. A slot for the same reason as `timer_insert`.
    pub timer_min_delay_ms: fn() -> u32,
    /// `FakeTimers::abort_signal_timeout_clock()` of the calling thread's VM.
    pub abort_signal_timeout_clock: fn() -> bun_event_loop::EventLoopTimer::Clock,
    /// Reads the calling thread's `Timer::All`; see `timer_insert`.
    pub timers_left: fn() -> TimersLeft,
    /// `RareData.defaultClientSslCtx()` — lazy default-trust-store client
    /// `SSL_CTX*`, shared by every `tls: true` outbound connection that didn't
    /// supply explicit options. The storage slot lives in `RareData`
    /// (low-tier) but population reaches `RuntimeState.ssl_ctx_cache`
    /// (`bun_runtime`, b2-cycle).
    pub default_client_ssl_ctx: fn(vm: &VirtualMachine) -> *mut uws::SslCtx,
    /// `RareData.sslCtxCache().getOrCreateOpts(opts, &err)` — per-VM
    /// digest-keyed weak `SSL_CTX*` cache. Returns a +1 ref or `None` on
    /// BoringSSL rejection (`err` populated). `SSLContextCache` lives in
    /// `bun_runtime::RuntimeState` (b2-cycle).
    pub ssl_ctx_cache_get_or_create: fn(
        vm: &VirtualMachine,
        opts: &uws::SocketContext::BunSocketContextOptions,
        err: &mut uws::create_bun_socket_error_t,
    ) -> Option<bun_boringssl::c::OwnedSslCtx>,
    /// `ObjectURLRegistry` lookup. Registry lives in `bun_runtime::webcore`.
    pub has_blob_url: fn(blob_id: &[u8]) -> bool,
    /// `bun_aot::module_keys::name_of_text` of the text behind an object URL.
    pub name_text_of_blob_url: fn(blob_id: &[u8], vm: &VirtualMachine) -> Option<Vec<u8>>,
    /// `blob()` of a `Response` or `Request`. If
    /// `value` downcasts to a `Response` or `Request` (both live in
    /// `bun_runtime::webcore`), return its body Blob wrapped in a resolved
    /// Promise; `Ok(None)` to fall through to the `Blob`/`BuildMessage`/
    /// `ResolveMessage` arms in `Macro::Run::coerce`.
    pub body_mixin_get_blob:
        fn(value: JSValue, global: &JSGlobalObject) -> JsResult<Option<JSValue>>,
    /// `process.exit(global, code)`. Main-thread is `noreturn`; in a worker
    /// it returns and the caller `panic!`s. Lives in `bun_runtime::node`
    /// (forward-dep cycle), so [`uncaught_exception`] reaches it through this
    /// slot instead of the linker.
    pub process_exit: fn(global: &JSGlobalObject, code: u8),
    /// `onBeforePrint()` for the `bun:test` runner, which lives in `bun_runtime`;
    /// `console.log` calls this so the test reporter can flush its line state
    /// before user output interleaves with it. No-op when `bun test` isn't
    /// running.
    pub console_on_before_print: fn(),
    /// `ConsoleObject.Formatter` runtime-type dispatch
    /// over `Response`/`Request`/`Blob`/`S3Client`/`Archive`/
    /// `BuildArtifact`/`FetchHeaders`/`Timer`/`Immediate`/`BuildMessage`/
    /// `ResolveMessage`/Jest asymmetric matchers. All of those types live in
    /// `bun_runtime`; the high tier owns the downcast + `write_format` calls.
    ///
    /// Returns `Ok(true)` when `value` was one of the runtime types and was
    /// fully formatted into `writer`; `Ok(false)` to fall through to the
    /// generic object printer.
    pub console_print_runtime_object: for<'a, 'f> fn(
        formatter: &'a mut crate::console_object::Formatter<'f>,
        writer: &'a mut dyn bun_io::Write,
        value: JSValue,
        enable_ansi_colors: bool,
    ) -> JsResult<bool>,
    /// Applies `--compile`-baked runtime flags to the
    /// worker's transpiler. `graph` is the same trait object stored in
    /// `vm.standalone_module_graph` (the high tier downcasts to its concrete
    /// `bun_standalone_graph::Graph` — the sole implementor).
    pub apply_standalone_runtime_flags: unsafe fn(
        transpiler: &mut Transpiler<'static>,
        graph: &'static dyn bun_resolver::StandaloneModuleGraph,
    ),
    /// Parse a Worker's `execArgv` for the flags in [`WorkerExecArgvFlags`].
    /// `None` if parsing failed.
    pub parse_worker_exec_argv_flags:
        unsafe fn(exec_argv: &[bun_core::WTFStringImpl]) -> Option<WorkerExecArgvFlags>,
    /// The message of `ERR_WORKER_INVALID_EXEC_ARGV`, if Node refuses these for a Worker.
    pub check_node_worker_options: unsafe fn(
        node_options: Option<&[u8]>,
        exec_argv: &[bun_core::WTFStringImpl],
    ) -> Option<Vec<u8>>,
    pub gate_builtins_of_worker: fn(vm: &VirtualMachine),
    /// OS-level cron calls and the memory pressure watcher, while the loop and `RareData` are alive.
    pub stop_watches_for_vm_teardown: fn(),
    /// Stops the in-process cron jobs. The reloaded script registers them again.
    pub cron_clear_all_reload: fn(),
    /// Standalone-graph sourcemap load.
    /// The concrete `bun_standalone_graph::Graph` / `File` / `LazySourceMap`
    /// live above `bun_jsc`; the high tier reaches them via the graph's own
    /// singleton accessor and returns the lazily-decoded map (already
    /// strong-ref'd via the returned `Arc`). [`resolve_source_mapping`]
    /// caches it into `source_mappings` so subsequent lookups hit the fast
    /// path. The caller gates the call on `vm.standalone_module_graph`.
    pub load_standalone_sourcemap:
        fn(path: &[u8]) -> Option<std::sync::Arc<bun_sourcemap::ParsedSourceMap>>,
    /// `TestReporterAgent.retroactivelyReportDiscoveredTests(agent, next_test_id)`.
    /// Walks the active test file's
    /// scope tree and emits `reportTestFoundWithLocation` for every test
    /// discovered before the inspector connected. `Jest` / `DescribeScope`
    /// live in `bun_runtime::test_runner` (forward-dep cycle), so the body is
    /// hoisted to the high tier; low-tier `Bun__TestReporterAgentEnable`
    /// dispatches here. `next_test_id` / the return value thread
    /// `TestReporterAgent::next_test_id` through by value; no-op returns it
    /// unchanged.
    pub retroactively_report_discovered_tests:
        fn(agent: &crate::debugger::TestReporterHandle, next_test_id: i32) -> i32,
    /// Cancel every `TimeoutObject` / `ImmediateObject` still in the calling
    /// thread's `timer::All` heap so their JS pins drop
    /// before the GC sweep. `timer::All` lives in `bun_runtime` (forward-dep);
    /// callers (`global_exit`, `WebWorker::shutdown`) are in this crate.
    ///
    /// `only`: just the timers script of that context set (the context
    /// stopped; the VM keeps running).
    /// Releases `Strong`s, so it runs while the JSC heap is alive.
    pub cancel_timers: fn(vm: &VirtualMachine, only: Option<&crate::ScriptExecutionContext>),
    /// A `--hot` run ends, before `hot_reload_counter` moves on. The timers of the runs before it are kept.
    pub end_hot_run_timers: fn(vm: &VirtualMachine, cancel: CancelHotRunTimers),
    /// Close the per-VM global DNS resolver's client while all that its queries and polls touch is live. No-op when the resolver was
    /// never lazily created. Called from `WebWorker::shutdown` / `global_exit`
    /// right after `close_all_socket_groups`.
    pub stop_dns_for_vm_teardown: fn() -> SweepResult,
    /// Stop every registered native handle behind a JS object (servers,
    /// listeners, fs watchers) — the stop phase for Rust-side JS classes, run
    /// with the VM alive right after the WebCore stop phase.
    ///
    /// # Safety
    /// The JSC heap is alive.
    pub stop_active_handles_for_vm_teardown: unsafe fn(vm: &VirtualMachine) -> SweepResult,
    /// Teardown only (never on a live VM): unlink every remaining EventLoopTimer.
    pub disarm_all_timers_for_vm_teardown: unsafe fn(),
}

bun_io::link_impl_EventLoopCtx! {
    Js for VirtualMachine => |this| {
        loop_() => (*this).uws_loop(),
        file_polls_ptr() => (*this).rare_data().file_polls(),
        // CROSS-THREAD: reached via `KeepAlive::unref_on_next_tick`.
        increment_pending_unref_counter() => {
            (*this)
                .pending_unref_counter
                .fetch_add(1, core::sync::atomic::Ordering::Relaxed);
        },
        after_event_loop_callback() => (*this).after_event_loop_callback.get(),
        set_after_event_loop_callback(cb, ctx) => {
            let vm = &*this;
            vm.after_event_loop_callback.set(cb);
            vm.after_event_loop_callback_ctx.set(ctx.map(|p| p.as_ptr()));
        },
        pipe_read_scratch() => &raw const *(*this).rare_data().pipe_read_scratch,
    }
}

impl VirtualMachine {
    #[inline]
    pub fn loop_ctx(&self) -> bun_io::EventLoopCtx {
        let this = core::ptr::from_ref(self).cast_mut();
        // SAFETY: the VM outlives what is made on its loop, and the vtable above takes no `&mut`.
        unsafe { bun_io::EventLoopCtx::new(bun_io::EventLoopCtxKind::Js, this) }
    }

    /// `RareData.defaultClientSslCtx()` — the VM-wide default-trust-store
    /// client `SSL_CTX*` (see [`RuntimeHooks::default_client_ssl_ctx`]).
    pub fn default_client_ssl_ctx(&self) -> *mut uws::SslCtx {
        let hooks = runtime_hooks().expect("RuntimeHooks not installed");
        (hooks.default_client_ssl_ctx)(self)
    }

    /// `RareData.sslCtxCache().getOrCreateOpts()` — a +1 `SSL_CTX` for `opts`
    /// from the per-VM weak cache (see
    /// [`RuntimeHooks::ssl_ctx_cache_get_or_create`]).
    pub fn ssl_ctx_cache_get_or_create(
        &self,
        opts: &uws::SocketContext::BunSocketContextOptions,
        err: &mut uws::create_bun_socket_error_t,
    ) -> Option<bun_boringssl::c::OwnedSslCtx> {
        let hooks = runtime_hooks().expect("RuntimeHooks not installed");
        (hooks.ssl_ctx_cache_get_or_create)(self, opts, err)
    }
}

impl VirtualMachine {
    /// `vm.timer.insert(timer)` — dispatches through `RuntimeHooks` because
    /// `Timer::All` lives in `bun_runtime` (b2-cycle).
    ///
    /// # Safety
    /// `timer` must point at a live `EventLoopTimer` not currently linked into
    /// the heap; caller must be on the JS thread.
    /// While linked it stays in the container `tag` names; only the heap writes links and states.
    #[inline]
    pub unsafe fn timer_insert(
        &self,
        timer: *const bun_event_loop::EventLoopTimer::EventLoopTimer,
    ) {
        let hooks = runtime_hooks().expect("RuntimeHooks not installed");
        // SAFETY: per fn contract.
        unsafe { (hooks.timer_insert)(self, timer) }
    }

    /// The shortest delay, in milliseconds, a timer armed now can have: 1 while `jest.useFakeTimers()` runs a timer's callback.
    #[inline]
    pub fn timer_min_delay_ms() -> u32 {
        let hooks = runtime_hooks().expect("RuntimeHooks not installed");
        (hooks.timer_min_delay_ms)()
    }

    /// The clock that an `AbortSignal.timeout()` armed now runs on.
    #[inline]
    pub fn abort_signal_timeout_clock() -> bun_event_loop::EventLoopTimer::Clock {
        let hooks = runtime_hooks().expect("RuntimeHooks not installed");
        (hooks.abort_signal_timeout_clock)()
    }
}

unsafe extern "Rust" {
    /// The single `&'static` instance, defined `#[no_mangle]` in
    /// `bun_runtime::jsc_hooks`. Link-time resolved — no `AtomicPtr`, no
    /// init-order hazard.
    /// `RuntimeHooks` is an immutable POD of fn-ptrs with a single definition;
    /// reading it has no precondition beyond the link succeeding → `safe static`.
    safe static __BUN_RUNTIME_HOOKS: RuntimeHooks;
}

#[inline]
pub fn runtime_hooks() -> Option<&'static RuntimeHooks> {
    // Link-time-resolved `&'static` Rust-ABI static. Always `Some` —
    // kept as `Option` so existing call sites (`if let Some(hooks)`) compile
    // unchanged; the branch folds away.
    Some(&__BUN_RUNTIME_HOOKS)
}

#[allow(improper_ctypes)] // VirtualMachine is opaque to C++; passed as `void*`
unsafe extern "C" {
    // safe: `worker_ptr` is C++'s own pointer handed back; remaining args are by-value scalars.
    safe fn Zig__GlobalObject__create(
        context_id: i32,
        mini_mode: bool,
        eval_mode: bool,
        worker_ptr: *mut c_void,
    ) -> *mut JSGlobalObject;
    // safe: `JSGlobalObject` is an opaque `UnsafeCell`-backed ZST handle (`&` is
    // ABI-identical to a non-null `*mut`); remaining args are by-value scalars.
    safe fn Bun__runNodeMain(global: &JSGlobalObject, main: NodeMain) -> JSValue;
    safe fn Bun__loadBuiltinEntryPoint(
        global: &JSGlobalObject,
        entry_point: BuiltinEntryPoint,
    ) -> Option<&JSInternalPromise>;
    safe fn NodeModuleModule__callOverriddenRunMain(
        global: &JSGlobalObject,
        argv1: JSValue,
    ) -> JSValue;
    safe fn JSC__JSInternalPromise__resolvedPromise(
        global: &JSGlobalObject,
        value: JSValue,
    ) -> Option<&JSInternalPromise>;
}

fn get_origin_timestamp() -> u64 {
    // Subtract the Y2K epoch so the timestamp fits in a u64 (nanoseconds).
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as i128)
        .unwrap_or(0);
    (now - ORIGIN_RELATIVE_EPOCH).max(0) as u64
}

impl VirtualMachine {
    /// `VirtualMachine.init(opts)` — allocate + wire the per-thread VM.
    ///
    /// Note: every step that names a `bun_runtime` / `bun_webcore` type
    /// (`Timer.All.init`, `Body.Value.HiveAllocator`, `configureDebugger`) is
    /// dispatched through `RuntimeHooks::init_runtime_state` so `bun_jsc` does
    /// not name those types directly. `log` outlives what the VM runs.
    pub fn init(
        log: *mut bun_ast::Log,
        mut opts: InitOptions,
    ) -> crate::CrateResult<&'static VirtualMachine> {
        jsc::mark_binding();

        let (origin_timer, origin_timestamp, loop_utilization) =
            match opts.node_worker_timing.take() {
                Some(timing) => (
                    timing.origin_timer,
                    timing.origin_timestamp,
                    Some(timing.utilization),
                ),
                None => (std::time::Instant::now(), get_origin_timestamp(), None),
            };

        let console = crate::console_object::ConsoleObject::new(
            bun_core::Output::raw_error_writer(),
            bun_core::Output::raw_writer(),
        );

        let context_id = opts
            .context_id
            .unwrap_or(if opts.is_main_thread { 1 } else { i32::MAX });
        if let Some(graph) = opts.graph {
            let _ = STANDALONE_MODULE_GRAPH.set(graph);
        }

        // Saves a `mi_heap_new`/`mi_heap_destroy` pair.
        static MAIN_HEAP: bun_core::Once<bun_alloc::Arena> = bun_core::Once::new();
        let heap = MAIN_HEAP.get_or_init(bun_alloc::Arena::borrowing_default);

        let mut args = core::mem::take(&mut opts.transform_options);
        let preserve_symlinks = args.preserve_symlinks.unwrap_or(false);
        let enable_source_maps = args.enable_source_maps;
        args.target = Some(bun_options_types::schema::api::Target::Bun);
        let env_loader = opts.env_loader.map(NonNull::as_ptr);
        let transpiler = Transpiler::init(heap, log, args, env_loader).inspect_err(|_| {
            bun_ast::expr::data::Store::deinit();
            bun_ast::stmt::data::Store::deinit();
        })?;

        let this = bun_core::heap::into_raw_nn(Box::<VirtualMachine>::new_uninit())
            .cast::<VirtualMachine>();
        let mut regular_event_loop = EventLoop::new(this);
        let _ = (regular_event_loop.tasks.get_mut()).ensure_unused_capacity(64);
        let vm = VirtualMachine {
            global: EnginePtr(Cell::new(core::ptr::null_mut())),
            transpiler: JsCell::new(transpiler),
            bun_watcher: JsCell::new(None),
            console,
            log: Cell::new(NonNull::new(log)),
            main: JsCell::new(None),
            main_entry_point: Cell::new(MainEntryPoint::File),
            did_look_for_server: Cell::new(false),
            main_resolved_path: JsCell::new(bun_core::String::EMPTY),
            main_hash: Cell::new(0),
            overridden_main: JsCell::default(),
            bake_config_plugins: JsCell::default(),
            bake_config_plugin_names: JsCell::default(),
            bake_pages: Cell::new(false),
            bake_framework: JsCell::default(),
            entry_point: JsCell::default(),
            origin: Default::default(),
            runtime_state: Cell::new(core::ptr::null_mut()),
            event_loop_handle: Cell::new(None),
            pending_unref_counter: Default::default(),
            preload: JsCell::default(),
            standalone_module_graph: opts.graph,
            finds_entry_points_by_path: opts.graph.is_some_and(|graph| {
                graph
                    .compiled_program()
                    .is_some_and(|program| !program.entry_points.is_empty())
            }),
            smol: opts.smol,
            dns_result_order: Cell::new(0),
            collects_v8_coverage: Cell::new(false),
            cpu_profiler_config: Cell::new(None),
            heap_profiler_config: Cell::new(None),
            sampling_profiler_directory: Cell::new(None),
            counters: Default::default(),
            hot_reload: Cell::new(HotReload::None),
            jsc_vm: EnginePtr(Cell::new(core::ptr::null_mut())),
            hide_bun_stackframes: Cell::new(true),
            is_shutting_down: Cell::new(false),
            has_run_cleanup_hooks: Cell::new(false),
            is_main_thread: Cell::new(opts.is_main_thread),
            exit_handler: Default::default(),
            default_tls_reject_unauthorized: Cell::new(None),
            default_verbose_fetch: Cell::new(None),
            source_mappings: Default::default(),
            has_loaded: Cell::new(false),
            entry_evaluation_started: Cell::new(false),
            had_errors: Cell::new(false),
            macros: JsCell::default(),
            macro_entry_points: JsCell::default(),
            macro_mode: Cell::new(false),
            macro_guard_depth: Cell::new(0),
            auto_killer: Default::default(),
            has_any_macro_remappings: Cell::new(false),
            is_from_devserver: false,
            has_enabled_macro_mode: Cell::new(false),
            is_in_preload: Cell::new(false),
            preload_hash: Cell::new(0),
            preloads_kept_for_reload: Cell::new(false),
            has_patched_run_main: Cell::new(false),
            has_module_hooks: Cell::new(false),
            has_abandoned_import: Cell::new(false),
            drained_before_entry_settled: Cell::new(false),
            transpiler_store: crate::runtime_transpiler_store::RuntimeTranspilerStore::init(),
            #[cfg(not(windows))]
            after_event_loop_callback_ctx: Cell::new(None),
            #[cfg(not(windows))]
            after_event_loop_callback: Cell::new(None),
            remap_stack_frames_mutex: bun_threading::Mutex::new(),
            argv: opts.argv,
            origin_timer,
            origin_timestamp,
            node_timing: NodeTiming::new(loop_utilization),
            gc_performance_entries_wait: Cell::new(false),
            overridden_performance_now: Cell::new(None),
            overridden_time_origin: Cell::new(None),
            macro_event_loop: EventLoop::new(this),
            regular_event_loop,
            // SAFETY: a field of the allocation.
            event_loop: Cell::new(unsafe { &raw const (*this.as_ptr()).regular_event_loop }),
            ref_strings: JsCell::default(),
            active_tasks: Cell::new(0),
            rare_data: OnceCell::new(),
            proxy_env_storage: Default::default(),
            pending_internal_promise: JsCell::default(),
            // Not `hot_reload_counter`'s 0, or a reload that races the first load drops its error.
            pending_internal_promise_reported_at: Cell::new(u32::MAX),
            hot_reload_deferred: Cell::new(false),
            entry_point_result: Default::default(),
            on_unhandled_rejection: Cell::new(VirtualMachine::default_on_unhandled_rejection),
            on_unhandled_rejection_ctx: Cell::new(None),
            on_unhandled_rejection_exception_list: Cell::new(None),
            unhandled_error_counter: Cell::new(0),
            is_running_vitest_entry: Cell::new(false),
            on_print_error_zig_exception: Cell::new(None),
            is_handling_uncaught_exception: Cell::new(false),
            emits_async_hooks_events: Cell::new(false),
            exit_on_uncaught_exception: Cell::new(false),
            suppress_fatal_uncaught: Cell::new(false),
            exits_like_node: Cell::new(false),
            reports_rejection: Cell::new(false),
            unhandled_rejections_quiet: Cell::new(false),
            hot_run_failed: Cell::new(false),
            timers_ran_after_error: Cell::new(false),
            aggressive_garbage_collection: Default::default(),
            module_loader: Default::default(),
            text_format_arena: Cell::new(None),
            gc_controller: Default::default(),
            worker: Cell::new(None),
            child_workers: JsCell::default(),
            jobs: JsCell::default(),
            handle: crate::VmHandle::new(this.as_ptr()),
            pending_ipc: Cell::new(None),
            hot_reload_counter: Cell::new(0),
            debugger: Cell::new(None),
            debugger_of_worker: core::cell::OnceCell::new(),
            has_started_debugger: Cell::new(false),
            is_inside_deferred_task_queue: Cell::new(false),
            suppress_microtask_drain: Cell::new(false),
            has_pending_test_step: Cell::new(false),
            channel_ref: Default::default(),
            channel_ref_overridden: Cell::new(false),
            channel_ref_should_ignore_one_disconnect_event_listener: Cell::new(false),
            deferred_task_called_js: Cell::new(false),
            commonjs_custom_extensions: JsCell::default(),
            has_mutated_built_in_extensions: Cell::new(0),
            initial_script_execution_context_identifier: context_id,
            root_context: crate::ScriptExecutionContext::root(),
            dead_context: crate::ScriptExecutionContext::dead(),
            graph_contexts: JsCell::default(),
            entered_context: Cell::new(None),
            is_in_on_resolve: Cell::new(false),
            test_isolation_enabled: Cell::new(false),
            test_isolation_generation: Cell::new(0),
            test_isolation_state: Default::default(),
            _pin: core::marker::PhantomPinned,
        };
        // SAFETY: a fresh allocation for a `VirtualMachine`, which lasts as `get` says.
        let vm: &'static VirtualMachine = unsafe {
            this.write(vm);
            this.as_ref()
        };
        VM.set(Some(this.as_ptr()));
        (vm.source_mappings).set_source_maps_support(SourceMapsSupport::all(enable_source_maps));
        vm.reach_milestone(Milestone::NodeStart);
        if opts.is_main_thread {
            MAIN_THREAD_VM.store(this.as_ptr(), core::sync::atomic::Ordering::Release);
        }

        vm.transpiler.with_mut(|t| {
            t.options.emit_dce_annotations = false;
            t.options.global_cache = opts.global_cache;
            t.resolver.opts.global_cache = opts.global_cache;
            t.resolver.opts.preserve_symlinks = preserve_symlinks;
            t.resolver.prefer_module_field = false;
            if bun_options_types::node_module_flags::RequireModule::LikeNode.is_set() {
                t.resolver.opts.require_adds_extensions_like_node();
            }
            if pretends_to_be_node() {
                t.resolver.opts.require_prefers_extensions_of_node();
            }
        });

        // Before the global object, whose creation arms `WTFTimer`s on `RuntimeState::timer`.
        if let Some(hooks) = runtime_hooks() {
            vm.runtime_state.set((hooks.init_runtime_state)(vm, &opts));
        }

        // JSGlobalObject creation. `ensure_waker()` must run before the FFI.
        vm.regular_event_loop.ensure_waker();
        if opts.is_main_thread {
            if let Some(graph) = standalone_module_graph() {
                crate::compiled_program::use_image(graph);
            }
        }
        vm.reach_milestone(Milestone::V8Start);
        let global =
            Zig__GlobalObject__create(context_id, opts.mini_mode, opts.eval_mode, opts.worker_ptr);
        // Sets the bound for a thread that skipped it at start (`configure_thread_no_js`).
        bun_core::StackCheck::configure_thread();
        vm.global.0.set(global);
        vm.regular_event_loop.copy_global_from(vm);
        // SAFETY: freshly created; live until teardown or an isolation swap.
        let global_ref = unsafe { &*global };
        vm.root_context.bind(crate::ContextId::from_raw(
            Zig__GlobalObject__contextIdentifier(global_ref),
        ));
        let jsc_vm = global_ref.vm().as_mut_ptr();
        vm.jsc_vm.0.set(jsc_vm);
        VMHolder::set_cached_global_object(Some(global));

        // `uws.Loop.get().internal_loop_data.jsc_vm
        // = vm.jsc_vm` — must run AFTER `jsc_vm` is set so C/uws callbacks can
        // recover the JSC VM via `internal_loop_data`.
        let uws_loop = uws::Loop::get();
        uws_loop.internal_loop_data.jsc_vm.set(jsc_vm.cast());
        vm.reach_milestone(Milestone::Environment);

        // `ParentDeathWatchdog` install for the main thread.
        // Must run AFTER `ensure_waker()` (above) has set `event_loop_handle`,
        // since on macOS the kqueue registration resolves the platform loop via
        // `loop_ctx → uws_loop()`. No-op off macOS / when `--no-orphans`
        // is not enabled. `init_with_module_graph` / `init_bake` route through
        // here with their caller's `is_main_thread`; `init_worker` passes
        // `false` so workers never arm the watchdog.
        if opts.is_main_thread {
            bun_io::ParentDeathWatchdog::install_on_event_loop(vm.loop_ctx());
        }

        if opts.smol {
            // SAFETY: written once during init.
            IS_SMOL_MODE.store(true, core::sync::atomic::Ordering::Relaxed);
        }

        // `Bun__standaloneInternalModuleBytecode` serves the executable's embedded bytecode to every VM in the
        // process, so every VM needs the executable's string table (the debugger thread's VM included).
        if let Some(graph) = standalone_module_graph() {
            vm.install_bytecode_string_table(graph);
            crate::bytecode_order_recorder::init_vm(vm, graph);
        }

        Ok(vm)
    }

    /// The path of the entry module, `None` when there is none (see `main` field doc).
    ///
    /// # Safety (callers)
    /// The slice borrows storage that outlives this VM (process-argv,
    /// resolver string store, standalone graph, or the owning `WebWorker`);
    /// see the field doc. Never freed by the VM.
    #[inline]
    pub fn main(&self) -> Option<&[u8]> {
        // `main` is a `RawSlice` whose storage outlives this VM (BACKREF — see
        // field doc); the invariant is encapsulated in `RawSlice::slice`.
        self.main.get().as_ref().map(|main| main.slice())
    }

    /// Set the entry-point path, or `None` for no entry module. Caller guarantees `path`'s storage
    /// outlives this VM (BACKREF — see `main` field doc).
    #[inline]
    pub fn set_main(&self, path: Option<&[u8]>) {
        self.main.set(path.map(bun_ptr::RawSlice::new));
        self.main_hash
            .set(path.map_or(0, bun_watcher::Watcher::get_hash));
    }

    pub fn entry_point_is_commonjs(&self) -> bool {
        self.entry_point_result.evaluated_as_cjs.get()
            || (self.main_entry_point.get() == MainEntryPoint::Compiled
                && crate::compiled_program::entry_point_is_commonjs(self.global()))
    }

    /// `eventLoop().waitForPromise(promise)` — spin tick/auto_tick until
    /// `promise` settles. Thin forwarder; body lives in
    /// [`crate::event_loop::EventLoop::wait_for_promise`].
    #[inline]
    pub fn wait_for_promise(&self, promise: jsc::AnyPromise) -> Result<(), jsc::Stopped> {
        self.event_loop().wait_for_promise(promise)
    }

    /// `eventLoop().autoTick()` — dispatched through the runtime hook
    /// (needs `Timer::All` for the poll timeout).
    #[inline]
    pub fn auto_tick(&self) {
        self.count_loop_iteration_of_wait();
        if let Some(hooks) = runtime_hooks() {
            (hooks.auto_tick)(self);
        } else {
            // No high tier (unit tests) — fall back to a non-blocking tick.
            self.event_loop().tick();
        }
    }

    /// `eventLoop().autoTickActive()` — like [`auto_tick`](Self::auto_tick)
    /// but only sleeps in the uSockets loop while it has active handles.
    /// The real body lives in `event_loop.rs`
    /// behind `` until the b2-cycle (`Timer::All`) breaks; until
    /// then route through the same `auto_tick` hook so drain loops in
    /// `on_before_exit` / `bun_main` still make forward progress.
    #[inline]
    pub fn auto_tick_active(&self) {
        self.count_loop_iteration();
        if let Some(hooks) = runtime_hooks() {
            (hooks.auto_tick_active)(self);
        } else {
            // No high-tier hook (unit tests) — drain JS tasks only so callers
            // observe forward progress without blocking on the I/O loop.
            self.event_loop().tick();
        }
    }

    /// `reloadEntryPoint(entry_path)` — set `main`, generate the synthetic
    /// `bun:main` entry, run preloads, and kick off module evaluation.
    /// `entry_path` is `None` for a built-in entry point with no entry module (`bun bake`).
    pub(crate) fn reload_entry_point(
        &self,
        entry_path: Option<&[u8]>,
    ) -> crate::CrateResult<&JSInternalPromise> {
        let entry_path = entry_path.map(crate::compiled_program::entry_module_key);
        self.has_loaded.set(false);
        self.set_main(entry_path);
        self.main_resolved_path.set(bun_core::String::EMPTY);
        self.overridden_main.set(Default::default());

        let hooks = runtime_hooks();
        bun_sys::permission::finish_startup();
        let _ = self.ensure_debugger(true);
        if pretends_to_be_node() {
            crate::cpp::Bun__enumerateGlobalsLikeNode(self.global());
        }
        {
            use bun_options_types::node_module_flags::{HAS_LOCAL_STORAGE_FILE, WEB_STORAGE};
            use core::sync::atomic::Ordering::Relaxed;
            if WEB_STORAGE.load(Relaxed)
                && crate::compiled_program::can_load_unused_library_modules()
            {
                crate::cpp::Bun__exposeWebStorage(
                    self.global(),
                    HAS_LOCAL_STORAGE_FILE.load(Relaxed),
                );
            }
        }

        // Node.js `--trace-*` and `--stack-trace-limit` flags need
        // `internal/process/pre_execution` to run before any user code.
        // `reload_entry_point` is the single funnel for the main entry,
        // workers, and `-e` evals, so this covers them all. Gated on a cheap
        // argv scan so the zero-flag path costs nothing; the module registry
        // caches the evaluation, so hot reloads and worker re-entries are
        // no-ops after the first call.
        //
        // Process argv is identical on every thread, so a worker spawned with
        // an explicit `execArgv: ['--trace-*']` from an untraced parent would
        // be missed by the global scan — also scan this VM's own worker
        // execArgv. (The JS side re-reads `process.execArgv`, so an explicit
        // empty execArgv under a traced parent stays a no-op there.)
        use bun_core::is_bootstrap_flag;
        let main_thread_vm = MAIN_THREAD_VM.load(core::sync::atomic::Ordering::Acquire);
        let program_argument_count =
            if self.standalone_module_graph.is_none() || main_thread_vm.is_null() {
                0
            } else if self.is_main_thread.get() {
                self.argv.len()
            } else {
                // SAFETY: the main thread's VM outlives a worker's, and only `init` writes `argv`.
                unsafe { (*main_thread_vm).argv }.len()
            };
        let argv = bun_core::argv();
        let needs_pre_execution = argv
            .iter()
            .take(argv.len().saturating_sub(program_argument_count))
            .any(is_bootstrap_flag)
            || bun_core::has_preset_bootstrap_flag()
            || bun_core::env_var::NODE_DEBUG::get_not_empty().is_some()
            || bun_sys::permission::is_enabled()
            || (self.standalone_module_graph.is_none()
                && bun_core::env_var::NODE_V8_COVERAGE
                    .get_not_empty()
                    .is_some())
            || V8_COVERAGE_WAS_STARTED.load(core::sync::atomic::Ordering::Relaxed)
            || (self.worker_ref()).is_some_and(|worker| worker.node_options().is_some())
            || self
                .worker_ref()
                .and_then(crate::web_worker::WebWorker::exec_argv)
                .is_some_and(|exec_argv| {
                    use bun_core::WTFStringImplExt as _;
                    exec_argv.iter().any(|&arg| {
                        // SAFETY: each entry borrows the C++ `WorkerOptions`
                        // array, kept alive by the owning `WebCore::Worker`
                        // for the worker's lifetime (see `WebWorker::argv`).
                        !arg.is_null()
                            && is_bootstrap_flag(unsafe { &*arg }.to_owned_slice_z().as_bytes())
                    })
                });
        if needs_pre_execution && crate::compiled_program::can_load_unused_library_modules() {
            // The C++ side catches and reports any JS exception thrown while
            // evaluating `internal/process/pre_execution`.
            crate::cpp::Bun__preExecutionBootstrap(self.global());
        } else if needs_pre_execution {
            crate::cpp::Bun__applyStackTraceLimitOption(self.global());
        }
        self.reach_milestone(Milestone::BootstrapComplete);
        if self.worker_ref().is_some() {
            self.start_loop_timing();
        }

        if matches!(
            self.main_entry_point.get(),
            MainEntryPoint::File | MainEntryPoint::Compiled | MainEntryPoint::OutsideExecutable
        ) {
            self.main_entry_point.set(match entry_path {
                Some(path) if crate::compiled_program::is_compiled_module(path) => {
                    MainEntryPoint::Compiled
                }
                Some(path) if crate::compiled_program::refuses_code_at(self.global(), path) => {
                    MainEntryPoint::OutsideExecutable
                }
                _ => MainEntryPoint::File,
            });
        }
        self.has_loaded.set(
            self.main_entry_point.get() == MainEntryPoint::Compiled
                && crate::compiled_program::runs_in_place(),
        );
        self.did_look_for_server.set(false);

        if let (MainEntryPoint::File, Some(entry_path)) = (self.main_entry_point.get(), entry_path)
        {
            let watch = self.is_watcher_enabled();
            self.entry_point
                .with_mut(|entry_point| entry_point.generate(watch, entry_path))
                .map_err(|_| crate::CrateError::ServerEntryPointGenerate)?;
        }

        if !self.transpiler.get().options.disable_transpilation && !self.preload.get().is_empty() {
            if let Some(hooks) = hooks {
                return (hooks.load_preloads)(self, AfterPreloads::Main);
            }
        }
        self.load_main()
    }

    pub fn load_after_preloads(
        &self,
        then: AfterPreloads,
    ) -> crate::CrateResult<&JSInternalPromise> {
        match then {
            AfterPreloads::Main => self.load_main_after_preloads(),
            AfterPreloads::TestFile => self.load_test_file(),
            AfterPreloads::Nothing => {
                let loaded = crate::JSPromise::resolved_promise(self.global(), JSValue::UNDEFINED);
                self.set_pending_internal_promise(Some(loaded));
                Ok(loaded)
            }
        }
    }

    fn load_main_after_preloads(&self) -> crate::CrateResult<&JSInternalPromise> {
        // Check if Module.runMain was patched.
        if self.has_patched_run_main.get()
            && matches!(
                self.main_entry_point.get(),
                MainEntryPoint::File | MainEntryPoint::Compiled | MainEntryPoint::OutsideExecutable
            )
        {
            bun_core::hint::cold();
            self.set_pending_internal_promise(None);
            let global_ref = self.global();
            let run_main_path = match (self.main_entry_point.get(), self.main()) {
                (MainEntryPoint::File, _) | (_, None) => MAIN_FILE_NAME,
                (_, Some(main)) => main,
            };
            let argv1 = bun_string_jsc::create_utf8_for_js(global_ref, run_main_path)?;
            let promise: &JSInternalPromise =
                match jsc::from_js_host_call_generic(global_ref, || {
                    NodeModuleModule__callOverriddenRunMain(global_ref, argv1)
                }) {
                    Ok(ret) => {
                        // If the override stored a promise itself, use that; otherwise
                        // wrap its return value.
                        if let Some(stored) = self.pending_internal_promise() {
                            return Ok(stored);
                        }
                        // `Promise.resolve(ret)` reads `ret.constructor` / `ret.then`,
                        // which may throw.
                        jsc::call_check_slow(global_ref, || {
                            JSC__JSInternalPromise__resolvedPromise(global_ref, ret)
                        })?
                        .ok_or(crate::CrateError::JSError)?
                    }
                    Err(err) => {
                        let rejected = crate::JSPromise::rejected_promise_with_caught_exception(
                            global_ref, err,
                        )?;
                        // Nobody else looks at a promise the override stored, so that stays
                        // the entry point's, and this one is left to the rejection tracker.
                        if let Some(stored) = self.pending_internal_promise() {
                            return Ok(stored);
                        }
                        // Whoever loads the entry point reports its promise, so, like the
                        // loader's, it is not for the rejection tracker as well.
                        rejected.set_handled();
                        rejected
                    }
                };
            self.set_pending_internal_promise(Some(promise));
            return Ok(promise);
        }
        self.load_main()
    }

    fn load_main(&self) -> crate::CrateResult<&JSInternalPromise> {
        // After the preloads, which can register providers.
        if bun_resolve_builtins::Gate::Vfs.is_open()
            && matches!(
                self.main_entry_point.get(),
                MainEntryPoint::File | MainEntryPoint::NodeWorker
            )
            && crate::compiled_program::can_load_unused_library_modules()
        {
            let global = self.global();
            match crate::cpp::Bun__finishVfsMounts(global) {
                Ok(entry) if entry.is_string() => {
                    let entry: &[u8] = entry.to_bun_string(global)?.to_owned_slice().leak();
                    self.set_main(Some(entry));
                    let watch = self.is_watcher_enabled();
                    self.entry_point
                        .with_mut(|entry_point| entry_point.generate(watch, entry))
                        .map_err(|_| crate::CrateError::ServerEntryPointGenerate)?;
                }
                Ok(_) => {}
                Err(err) => {
                    let rejected =
                        crate::JSPromise::rejected_promise_with_caught_exception(global, err)?;
                    rejected.set_handled();
                    self.set_pending_internal_promise(Some(rejected));
                    return Ok(rejected);
                }
            }
        }

        // After the preloads, which can be polyfills.
        if bun_options_types::node_module_flags::FROZEN_INTRINSICS
            .load(core::sync::atomic::Ordering::Relaxed)
        {
            crate::cpp::Bun__freezeIntrinsics(self.global());
        }

        if let MainEntryPoint::Node(main) = self.main_entry_point.get() {
            let global = self.global();
            self.has_loaded.set(true);
            let promise = match jsc::from_js_host_call(global, || Bun__runNodeMain(global, main)) {
                Ok(result) => match result.as_promise() {
                    // SAFETY: a live cell, which the pending promise keeps alive from here on.
                    Some(of_module) => unsafe { &*core::ptr::from_ref(of_module) },
                    None => {
                        self.entry_point_result.evaluated_as_cjs.set(true);
                        self.drain_microtasks();
                        crate::JSPromise::resolved_promise(global, JSValue::UNDEFINED)
                    }
                },
                Err(err) => {
                    // Ahead of the ticks and jobs that the script queued.
                    self.entry_point_result.evaluated_as_cjs.set(true);
                    let exception = global.take_exception(err);
                    let _ = self.uncaught_exception_of_entry_point(global, exception);
                    self.drain_microtasks();
                    crate::JSPromise::resolved_promise(global, JSValue::UNDEFINED)
                }
            };
            promise.set_handled();
            self.set_pending_internal_promise(Some(promise));
            return Ok(promise);
        }
        let builtin = match self.main_entry_point.get() {
            MainEntryPoint::File
            | MainEntryPoint::Compiled
            | MainEntryPoint::OutsideExecutable
            | MainEntryPoint::Node(_) => None,
            MainEntryPoint::Html => Some(BuiltinEntryPoint::Html),
            MainEntryPoint::Bake => Some(BuiltinEntryPoint::Bake),
            MainEntryPoint::NodeInspect => Some(BuiltinEntryPoint::NodeInspect),
            MainEntryPoint::NodeWorker => Some(BuiltinEntryPoint::NodeWorker),
        };
        let global = self.global();
        let promise = if let Some(builtin) = builtin {
            // The built-in module is the main module, so what it imports loads as the imports of a
            // main module do (`has_loaded`): a file of an unknown type is a file, not a script.
            if !self.transpiler.get().options.disable_transpilation {
                self.has_loaded.set(true);
            }
            jsc::from_js_host_call_generic(global, || Bun__loadBuiltinEntryPoint(global, builtin))?
                .ok_or(crate::CrateError::JSError)?
        } else if self.main_entry_point.get() != MainEntryPoint::File
            && !self.transpiler.get().options.disable_transpilation
        {
            // The path is the key of the module: there is nothing to resolve.
            let main = (self.main()).expect("the entry point has a path");
            let main_str = bun_core::StringView::from_bytes(main);
            jsc::JSModuleLoader::load_and_evaluate_module(global, &main_str)
                .ok_or(crate::CrateError::JSError)?
        } else if !self.transpiler.get().options.disable_transpilation {
            let name = bun_core::StringView::borrow_utf8(MAIN_FILE_NAME);
            jsc::JSModuleLoader::load_and_evaluate_module(global, &name)
                .ok_or(crate::CrateError::JSError)?
        } else {
            let main = (self.main()).expect("a file entry point has a path");
            let main_str = bun_core::StringView::from_bytes(main);
            jsc::JSModuleLoader::resolve_and_load_and_evaluate_module(global, &main_str)
                .ok_or(crate::CrateError::JSError)?
        };

        self.set_pending_internal_promise(Some(promise));
        Ok(promise)
    }

    /// `loadEntryPoint(entry_path)` — `reload_entry_point` + spin until the
    /// returned promise settles.
    pub fn load_entry_point(
        &self,
        entry_path: Option<&[u8]>,
    ) -> crate::CrateResult<&JSInternalPromise> {
        let promise = self.reload_entry_point(entry_path)?;

        // pending_internal_promise can change if hot module reloading is enabled
        if self.is_watcher_enabled() {
            loop {
                let Some(p) = self.pending_internal_promise() else {
                    break;
                };
                if p.status() != crate::js_promise::Status::Pending {
                    break;
                }
                self.event_loop().tick();
                let Some(p) = self.pending_internal_promise() else {
                    break;
                };
                if p.status() == crate::js_promise::Status::Pending {
                    self.auto_tick();
                }
            }
        } else {
            if promise.status() == crate::js_promise::Status::Rejected {
                return Ok(promise);
            }
            let is_over = || {
                promise.status() != crate::js_promise::Status::Pending
                    || ((self.has_abandoned_import.get()
                        || (pretends_to_be_node() && self.drained_before_entry_settled.get()))
                        && !self.is_event_loop_alive())
            };
            // A top-level await may wait for what a listener of 'beforeExit' does.
            let has_drained = || {
                let is_alive = self.is_event_loop_alive_despite_errors();
                if is_alive {
                    self.drained_before_entry_settled.set(false);
                }
                !is_alive
                    && (pretends_to_be_node() || !self.has_work_left())
                    && !self.drained_before_entry_settled.get()
                    && self.unhandled_error_counter.get() == 0
            };
            self.event_loop().tick();
            let mut went_on = false;
            while (self.event_loop().wait_until(|| is_over() || has_drained())).is_ok()
                && !is_over()
            {
                self.on_before_exit();
                self.drained_before_entry_settled.set(true);
                // A signal can still settle it.
                went_on = !is_over();
                self.exit_on_uncaught_exception.set(!went_on);
            }
            if went_on {
                self.drained_before_entry_settled.set(false);
            }
        }

        Ok(self.pending_internal_promise().unwrap_or(promise))
    }
}

/// Synthesize a JS `BuildMessage` / `ResolveMessage` / `AggregateError` from
/// the parser `log` for a failed fetch, so the import promise rejects with a
/// real Error instead of `undefined`.
pub fn process_fetch_log(
    global_this: &JSGlobalObject,
    specifier: &bun_core::String,
    referrer: &bun_core::String,
    log: &mut bun_ast::Log,
    err: crate::CrateError,
) -> JSValue {
    use crate::{BuildMessage, ResolveMessage};

    // Helper: on error, swap in the pending exception value.
    let take =
        |r: JsResult<JSValue>| -> JSValue { r.unwrap_or_else(|e| global_this.take_exception(e)) };

    // `ResolveMessage::create` takes raw `&[u8]` and stores them verbatim, so
    // we must convert to UTF-8 here.
    let referrer_utf8 = referrer.to_utf8();

    let msg_to_js = |msg: bun_ast::Msg| -> JSValue {
        take(match msg.metadata {
            bun_ast::Metadata::Build | bun_ast::Metadata::TypeScript { .. } => {
                BuildMessage::create(global_this, msg)
            }
            bun_ast::Metadata::Resolve(_) => {
                ResolveMessage::create(global_this, &msg, referrer_utf8.slice())
            }
        })
    };

    let error = match log.msgs.len() {
        0 => {
            let msg = bun_ast::Msg {
                data: bun_ast::range_data(
                    None,
                    bun_ast::Range::NONE,
                    format!("{} while building {specifier}", err.name()).into_bytes(),
                ),
                ..Default::default()
            };
            take(BuildMessage::create(global_this, msg))
        }

        1 => {
            // Note: `Msg` is not `Copy`, so move it out — the caller deinits
            // the log immediately after, so consuming the vec is sound.
            let msg = log.msgs.swap_remove(0);
            msg_to_js(msg)
        }

        _ => {
            // On-stack array: the conservative GC stack scan is the only
            // thing keeping these wrappers alive until
            // `create_aggregate_error` stores them. A heap `Vec` is invisible
            // to that scan, so a GC triggered by a later `create` could sweep
            // the earlier cells and free their native
            // `BuildMessage`/`ResolveMessage` out from under us.
            let mut errors_stack: [JSValue; 256] = [JSValue::default(); 256];
            let len = log.msgs.len().min(errors_stack.len());
            for (i, msg) in log.msgs.drain(..len).enumerate() {
                errors_stack[i] = msg_to_js(msg);
            }

            take(global_this.create_aggregate_error(
                &errors_stack[..len],
                format_args!("{len} errors building \"{specifier}\""),
            ))
        }
    };
    if pretends_to_be_node() {
        return Bun__buildErrorAsSyntaxError(global_this, error);
    }
    error
}

// ──────────────────────────────────────────────────────────────────────────
// RuntimeSourceMapHandler
// ──────────────────────────────────────────────────────────────────────────

/// Holds fields of the VM, not the VM: the transpiler's worker threads print too.
pub struct RuntimeSourceMapHandler<'a> {
    pub(crate) source_mappings: &'a SavedSourceMap,
    pub(crate) debugger: Option<&'a crate::debugger::Debugger>,
    pub(crate) cache: &'a RuntimeTranspilerCache,
    /// `Ast::source_mapping_url` of the tree that is printed.
    pub(crate) source_mapping_url: bun_ast::Range,
    /// The source maps switch as the JS thread had it when it asked for the module.
    pub(crate) support: SourceMapsSupport,
}

impl bun_js_printer::OnSourceMapChunk for RuntimeSourceMapHandler<'_> {
    fn on_source_map_chunk(
        &self,
        chunk: bun_sourcemap::Chunk,
        source: &bun_ast::Source,
        output: &mut bun_core::MutableString,
        module_info: Option<&bun_js_printer::analyze_transpiled_module::ModuleInfo>,
    ) -> bun_js_printer::Result<()> {
        self.cache.put(
            &output.list,
            &chunk.buffer.list,
            module_info,
            self.source_mapping_url,
        )?;

        // Take the inline-sourcemap path only when a
        // debugger is present AND it is *not* in `.connect` mode — `.connect`
        // (VSCode-extension) clients fall through to the `source_mappings`
        // fast-path handler.
        let wants_inline_source_map = matches!(
            self.debugger,
            Some(d) if d.mode != crate::debugger::Mode::Connect
        );
        if !wants_inline_source_map {
            return self.source_mappings.put_mappings(
                source,
                chunk.buffer,
                self.source_mapping_url,
                self.support,
            );
        }
        self.append_inline_source_map(chunk, source, output)
    }
}

impl RuntimeSourceMapHandler<'_> {
    /// When the inspector is enabled, we want to generate an inline sourcemap.
    /// And, for now, we also store it in `source_mappings` like normal.
    /// This is hideously expensive memory-wise...
    fn append_inline_source_map(
        &self,
        chunk: bun_sourcemap::Chunk,
        source: &bun_ast::Source,
        output: &mut bun_core::MutableString,
    ) -> bun_js_printer::Result<()> {
        let mut temp_json_buffer = bun_core::MutableString::init_empty();
        // `defer temp_json_buffer.deinit()` → Drop.
        chunk
            .print_source_map_contents_from_internal::<true>(source, &mut temp_json_buffer, true)
            .map_err(|_| bun_js_printer::Error::WriteFailed)?;
        const SOURCE_MAP_URL_PREFIX_START: &[u8] =
            b"//# sourceMappingURL=data:application/json;base64,";
        // TODO: do we need to %-encode the path?
        let source_url_len = source.path.text.len();
        const SOURCE_MAPPING_URL: &[u8] = b"\n//# sourceURL=";
        let prefix_len =
            SOURCE_MAP_URL_PREFIX_START.len() + SOURCE_MAPPING_URL.len() + source_url_len;

        self.source_mappings
            .put_mappings(source, chunk.buffer, self.source_mapping_url, self.support)
            .map_err(|_| bun_js_printer::Error::WriteFailed)?;

        let encode_len = bun_base64::encode_len(temp_json_buffer.list.as_slice());
        output.grow_if_needed(encode_len + prefix_len + 2)?;
        output.append_assume_capacity(b"\n");
        output.append_assume_capacity(SOURCE_MAP_URL_PREFIX_START);
        bun_base64::encode_append(&mut output.list, &temp_json_buffer.list);
        output.append_assume_capacity(SOURCE_MAPPING_URL);
        // TODO: do we need to %-encode the path?
        output.append_assume_capacity(source.path.text);
        output.append(b"\n")?;
        Ok(())
    }
}

// ──────────────────────────────────────────────────────────────────────────
// ──────────────────────────────────────────────────────────────────────────
// Options / IPC — supporting types referenced by the impl below.
// ──────────────────────────────────────────────────────────────────────────

/// `allocator` dropped per §Allocators (global mimalloc).
#[derive(Default)]
pub struct Options {
    pub args: bun_options_types::schema::api::TransformOptions,
    // BORROW_PARAM (`&'a mut bun_dotenv::Loader`) — caller-owned; the loader
    // outlives the VM, so the inner lifetime is erased to `'static`.
    pub env_loader: Option<NonNull<bun_dotenv::Loader>>,
    pub smol: bool,
    // LAYERING: real type is `bun_runtime::dns_jsc::Order` (forward
    // dep); stored as its `u8` repr.
    pub dns_result_order: u8,
    /// `--print` needs the result from evaluating the main module.
    pub eval: bool,
    // Note: layering — concrete `bun_standalone_graph::Graph` is in a
    // forward-dep crate; callers pass it as the resolver's trait object so
    // both VM and resolver can hold it without the cycle.
    pub graph: Option<&'static dyn bun_resolver::StandaloneModuleGraph>,
    // Note: debugger
    // configuration is plumbed through `RuntimeHooks::ensure_debugger` (the
    // CLI option struct lives in `bun_cli`, a forward dep). See
    // `runtime/jsc_hooks.rs` for the `configureDebugger` call site.
    pub is_main_thread: bool,
    pub argv: &'static [Box<[u8]>],
}

/// Inherited IPC channel recorded at env load; consumed by `bun_runtime`'s
/// `ipc_host::get_ipc_instance` when the entry point starts to run or JS first uses it.
#[derive(Clone, Copy)]
pub struct PendingIpc {
    pub fd: bun_sys::Fd,
    pub advanced: bool,
    pub v8: bool,
}

/// What Node.js, where `import` reads its specifier as a URL, says about one that was not found.
#[cold]
fn explain_failure_of_url(specifier: &[u8], importer: &[u8]) -> Option<NodeError> {
    use bun_core::strings;
    let is_path = !bun_resolver::is_package_path(specifier);
    let is_url = strings::contains(specifier, b"://")
        || (pretends_to_be_node() && strings::contains_char(specifier, b':'));
    if (is_path && strings::index_of_any(specifier, b"%\\#").is_none())
        // May be the path of a `file:` URL, which is decoded already.
        || bun_paths::is_absolute(specifier)
        || (!is_path && !is_url)
        || specifier.starts_with(b"node:")
        || specifier.starts_with(b"bun:")
    {
        return None;
    }
    let base = bun_url::file_url_from_string(&bun_core::StringView::borrow_utf8(importer));
    let base = bun_url::whatwg::Parsed::from_string(&base).filter(|_| is_path);
    let url = bun_url::whatwg::Parsed::from_string_with_base(
        &bun_core::StringView::borrow_utf8(specifier),
        base.as_deref(),
    )?;
    let (protocol, pathname) = (url.protocol().to_utf8(), url.pathname().to_utf8());
    if *protocol != *b"file" {
        let hint = match cfg!(windows) && protocol.len() == 1 {
            true => ". On Windows, absolute paths must be valid file:// URLs",
            false => "",
        };
        return Some(NodeError::new(
            "ERR_UNSUPPORTED_ESM_URL_SCHEME",
            format!(
                "Only URLs with a scheme in: file, data, and node are supported by the default ESM loader{hint}. Received protocol '{}:'",
                bstr::BStr::new(&*protocol)
            ),
        ));
    }
    if bun_resolver::node_error::has_encoded_separator(&pathname) {
        return Some(NodeError::encoded_separator(&pathname, importer));
    }
    if !cfg!(windows) && !url.host().to_utf8().is_empty() {
        return Some(NodeError::new(
            "ERR_INVALID_FILE_URL_HOST",
            format!(
                "File URL host must be \"localhost\" or empty on {}",
                bun_core::Environment::OS.name_string()
            ),
        ));
    }
    let path = bun_url::path_from_file_url(&url.href());
    let path_utf8 = path.to_utf8();
    match crate::node_module_module::stat(&path_utf8) {
        0 => None,
        1 => Some(NodeError::directory_import(&path_utf8, importer)),
        _ => Some(NodeError::missing_file(&path_utf8, importer)),
    }
}

/// Caller intent for runtime module resolution.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ResolveMode {
    Esm,
    Require,
    /// `require.resolve()`: returns the bare specifier for Node builtins.
    RequireResolve,
    /// `import.meta.resolve()`, `Bun.resolveSync()`: ESM resolution that loads nothing.
    EsmResolve,
}

impl ResolveMode {
    #[inline]
    pub fn is_esm(self) -> bool {
        matches!(self, Self::Esm | Self::EsmResolve)
    }

    #[inline]
    pub fn import_kind(self) -> bun_ast::ImportKind {
        match self {
            Self::Esm | Self::EsmResolve => bun_ast::ImportKind::Stmt,
            Self::Require => bun_ast::ImportKind::Require,
            Self::RequireResolve => bun_ast::ImportKind::RequireResolve,
        }
    }

    /// The caller only wants the path; nothing is loaded.
    #[inline]
    pub fn only_resolves(self) -> bool {
        matches!(self, Self::RequireResolve | Self::EsmResolve)
    }

    /// For functions that load nothing when they resolve as ESM (`import.meta.resolveSync()`).
    #[inline]
    pub fn loading_nothing_if_esm(self) -> Self {
        match self {
            Self::Esm => Self::EsmResolve,
            mode => mode,
        }
    }

    /// Fold the two-bool encoding the C++ FFI boundary passes.
    #[inline]
    pub fn from_ffi_bools(is_esm: bool, is_user_require_resolve: bool) -> Self {
        if is_esm {
            Self::Esm
        } else if is_user_require_resolve {
            Self::RequireResolve
        } else {
            Self::Require
        }
    }
}

/// Output slot for module resolution: the resolved path and query string.
#[derive(Default)]
pub struct ResolveFunctionResult<'r> {
    pub path: &'r [u8],
    pub(crate) query_string: &'r [u8],
}

/// What a specifier resolves to, for all VMs with `defers_requires`. Like Node.js's `Module._pathCache`, it is for good.
pub struct SharedResolution(Vec<u8>);

static SHARED_RESOLUTIONS: bun_threading::RwLock<
    Option<bun_collections::HashMap<Vec<u8>, &'static [u8]>>,
> = bun_threading::RwLock::new(None);

impl SharedResolution {
    pub fn new(directory: &[u8], specifier: &[u8], is_esm: bool) -> Self {
        Self(match bun_paths::is_absolute(specifier) {
            true => [&[u8::from(is_esm)], specifier].concat(),
            false => [&[u8::from(is_esm)], directory, b"\0", specifier].concat(),
        })
    }

    pub fn get(&self) -> Option<&'static [u8]> {
        SHARED_RESOLUTIONS.read().as_ref()?.get(&self.0).copied()
    }

    pub fn set(self, path: &[u8]) {
        if !bun_paths::is_absolute(path) {
            return;
        }
        let mut all = SHARED_RESOLUTIONS.write();
        let all = all.get_or_insert_default();
        // `$Bun_defer` requires what it has resolved.
        let itself = all.entry(Self::new(b"", path, false).0);
        let path = *itself.or_insert_with(|| Box::leak(path.into()));
        all.insert(self.0, path);
    }
}

fn normalize_specifier_for_resolution<'a>(
    specifier_: &'a [u8],
    query_string: &mut &'a [u8],
) -> &'a [u8] {
    // In a `data:` URL everything after the comma is the payload; a `?` is
    // part of the data, not a query string.
    if bun_core::strings::has_prefix_comptime(specifier_, b"data:") {
        return specifier_;
    }
    if let Some(i) = bun_core::strings::index_of_char_usize(specifier_, b'?') {
        *query_string = &specifier_[i..];
        &specifier_[..i]
    } else {
        specifier_
    }
}

/// Run a synchronous GC sweep on this thread's VM iff it was created for a
/// bundler-worker macro and is otherwise quiescent. The
/// macro VM is intentionally never dropped (per-worker dealloc is
/// unimplemented), so JS-wrapper-owned native boxes — e.g. a
/// `new Bun.Transpiler()` constructed inside a macro body — would otherwise
/// outlive the worker thread's TLS root and be reported by LSan once the
/// `leak:bun_js_parser_jsc::Macro` suppression is gone.
///
/// Only invoked from `bun_bundler::ThreadPool::Worker::drop` (the call site
/// is the discriminant — JS `Worker` threads never reach it).
pub fn collect_macro_vm_garbage() {
    let Some(vm_ref) = VirtualMachine::get_or_null() else {
        return;
    };
    if !vm_ref.has_enabled_macro_mode.get() {
        return;
    }
    debug_assert!(!vm_ref.is_main_thread.get());
    debug_assert_eq!(vm_ref.macro_guard_depth.get(), 0);
    vm_ref.jsc_vm().run_gc(true);
}

fn normalize_source(source: &[u8]) -> &[u8] {
    if let Some(rest) = source.strip_prefix(b"file://") {
        return rest;
    }
    source
}

// `JSGlobalObject` / `VM` are opaque `UnsafeCell`-backed ZST handles, so
// `&T` is ABI-identical to a non-null `T*`.
unsafe extern "C" {
    safe fn Bun__promises__isErrorLike(global: &JSGlobalObject, reason: JSValue) -> bool;
    safe fn Bun__promises__emitUnhandledRejectionWarning(
        global: &JSGlobalObject,
        reason: JSValue,
        promise: JSValue,
    );
    safe fn Bun__noSideEffectsToString(
        vm: &VM,
        global: &JSGlobalObject,
        reason: JSValue,
    ) -> JSValue;
    safe fn BakeCreateProdGlobal() -> *mut JSGlobalObject;
}

impl VirtualMachine {
    /// Whether native addons (`process.dlopen`) are allowed (`--no-addons` disables them).
    #[unsafe(export_name = "Bun__VM__allowAddons")]
    pub(crate) extern "C" fn allow_addons(this: &VirtualMachine) -> bool {
        this.transpiler
            .get()
            .options
            .transform_options
            .allow_addons
            .unwrap_or(true)
    }

    /// `--disallow-code-generation-from-strings`, as a `bun_core::CodeGenerationFromStrings`.
    /// The process's, so it takes no `VirtualMachine`. C++ does not ask a build that has the
    /// level as a constant (CodeGenerationFromStrings.h).
    #[cfg(not(bun_disallow_code_generation_from_strings))]
    #[unsafe(export_name = "Bun__codeGenerationFromStrings")]
    pub(crate) extern "C" fn code_generation_from_strings_for_cpp() -> u8 {
        bun_core::code_generation_from_strings() as u8
    }

    #[cfg(not(bun_disallow_code_generation_from_strings))]
    #[unsafe(export_name = "Bun__isCodeGenerationDisallowedByFlags")]
    pub(crate) extern "C" fn is_code_generation_disallowed_by_flags_for_cpp() -> bool {
        bun_core::code_generation_from_strings_by_flags()
            != bun_core::CodeGenerationFromStrings::Allowed
    }

    #[cfg(not(bun_disallow_code_generation_from_strings))]
    #[unsafe(export_name = "Bun__isCodeGenerationDisallowedByTrimming")]
    pub(crate) extern "C" fn is_code_generation_disallowed_by_trimming_for_cpp() -> bool {
        bun_core::is_code_generation_disallowed_by_trimming()
            && bun_core::code_generation_from_strings_by_flags()
                == bun_core::CodeGenerationFromStrings::Allowed
    }

    #[cfg(not(bun_disallow_code_generation_from_strings))]
    #[unsafe(export_name = "Bun__isCodeGenerationDisallowedByCompiledProgram")]
    pub(crate) extern "C" fn is_code_generation_disallowed_by_compiled_program_for_cpp() -> bool {
        bun_core::is_code_generation_disallowed_by_compiled_program()
            && bun_core::code_generation_from_strings_by_flags()
                == bun_core::CodeGenerationFromStrings::Allowed
    }

    #[cfg(not(bun_disallow_code_generation_from_strings))]
    #[unsafe(export_name = "Bun__isCodeGenerationStrictOnlyBesideCompiledProgram")]
    pub(crate) extern "C" fn is_strict_only_beside_compiled_program_for_cpp() -> bool {
        bun_core::is_strict_only_beside_compiled_program()
    }

    #[cfg(not(bun_disallow_code_generation_from_strings))]
    #[unsafe(export_name = "Bun__isCodeGenerationFromStringsStrictByFlags")]
    pub(crate) extern "C" fn is_code_generation_from_strings_strict_by_flags_for_cpp() -> bool {
        bun_core::code_generation_from_strings_by_flags()
            == bun_core::CodeGenerationFromStrings::Strict
    }

    /// `module.getSourceMapsSupport()` and `process.sourceMapsEnabled`.
    #[unsafe(export_name = "Bun__VM__sourceMapsSupport")]
    pub(crate) extern "C" fn source_maps_support(this: &VirtualMachine) -> SourceMapsSupport {
        this.source_mappings.source_maps_support()
    }

    /// `module.setSourceMapsSupport()` and `process.setSourceMapsEnabled()`.
    #[unsafe(export_name = "Bun__VM__setSourceMapsSupport")]
    pub(crate) extern "C" fn set_source_maps_support(
        this: &VirtualMachine,
        support: SourceMapsSupport,
    ) {
        this.source_mappings.set_source_maps_support(support);
    }

    /// Whether the switch asks for the own source map of the module `key`. `bun test --isolate` keeps a transpiled module for the answer it was transpiled with.
    #[unsafe(export_name = "Bun__VM__sourceMapsApplyTo")]
    pub(crate) extern "C" fn source_maps_apply_to(
        this: &VirtualMachine,
        key: &bun_core::String,
    ) -> bool {
        let support = this.source_mappings.source_maps_support();
        support.enabled && (support.node_modules || support.applies_to(key.to_utf8().slice()))
    }

    /// A hook gave `Module.prototype._compile` another text for the module `key` than the loader gave the hook.
    #[unsafe(export_name = "Bun__VM__forgetOwnSourceMap")]
    pub(crate) extern "C" fn forget_own_source_map(this: &VirtualMachine, key: &bun_core::String) {
        this.source_mappings
            .forget_own_source_map(key.to_utf8().slice());
    }

    /// Whether `bun:ffi` `cc()` is allowed (`--no-ffi-cc` and `--no-addons` disable it).
    pub fn allow_ffi_cc(&self) -> bool {
        let opts = &self.transpiler.get().options.transform_options;
        opts.allow_ffi_cc.unwrap_or(true) && opts.allow_addons.unwrap_or(true)
    }

    /// Whether to warn when a previously-unhandled rejection later gains a handler.
    #[unsafe(export_name = "Bun__VM__allowRejectionHandledWarning")]
    pub(crate) extern "C" fn allow_rejection_handled_warning(this: &VirtualMachine) -> bool {
        use bun_options_types::schema::api::UnhandledRejections;
        this.unhandled_rejections_mode() != UnhandledRejections::Bun
    }

    /// The configured `--unhandled-rejections` mode (defaults to Bun's behavior).
    pub(crate) fn unhandled_rejections_mode(
        &self,
    ) -> bun_options_types::schema::api::UnhandledRejections {
        use bun_options_types::schema::api::UnhandledRejections;
        self.transpiler
            .get()
            .options
            .transform_options
            .unhandled_rejections
            .unwrap_or(UnhandledRejections::Bun)
    }

    /// Whether TLS certificate verification is enforced, from the cached override or the env loader.
    pub fn get_tls_reject_unauthorized(&self) -> bool {
        if let Some(v) = self.default_tls_reject_unauthorized.get() {
            return v;
        }
        self.transpiler
            .get()
            .env_mut()
            .get_tls_reject_unauthorized()
    }

    /// The TLS 1.2 list assigned through `tls.DEFAULT_CIPHERS`, `None` when never assigned.
    pub(crate) fn tls_default_ciphers(&self) -> Option<&[u8]> {
        self.rare_data.get()?.tls_default_ciphers()
    }

    /// Returns the `tls.setDefaultCACertificates()` list, or `None` if it was never called.
    pub(crate) fn tls_default_ca(&self) -> Option<&[Box<[u8]>]> {
        self.rare_data.get()?.tls_default_ca()
    }

    /// Fills what `given` leaves out from `NODE_TLS_REJECT_UNAUTHORIZED` (clients only), `tls.DEFAULT_CIPHERS` and `tls.setDefaultCACertificates()`.
    pub fn tls_config(
        &self,
        given: bun_http::ssl_config::Builder,
        is_server: bool,
    ) -> bun_http::ssl_config::SSLConfig {
        let reject_unauthorized = given
            .reject_unauthorized
            .unwrap_or_else(|| is_server || self.get_tls_reject_unauthorized());
        given.build(
            reject_unauthorized,
            self.tls_default_ciphers(),
            self.tls_default_ca(),
        )
    }

    /// Changes when `tls.DEFAULT_CIPHERS` or `tls.setDefaultCACertificates()` does.
    pub fn tls_defaults_version(&self) -> u64 {
        self.rare_data
            .get()
            .map_or(0, |rare| rare.tls_defaults_version.get())
    }

    /// Returns true if `tls.DEFAULT_CIPHERS` or `tls.setDefaultCACertificates()` overrides what a client with no TLS options uses.
    pub fn tls_client_defaults_set(&self) -> bool {
        self.tls_default_ciphers().is_some() || self.tls_default_ca().is_some()
    }

    /// Registers a spawned subprocess with the auto-killer.
    pub fn on_subprocess_spawn(&self, process: &bun_ptr::RefPtr<bun_spawn::Process>) {
        self.auto_killer.on_subprocess_spawn(process);
    }

    /// Unregisters an exited subprocess from the auto-killer.
    pub fn on_subprocess_exit(&self, process: &bun_ptr::RefPtr<bun_spawn::Process>) {
        self.auto_killer.on_subprocess_exit(process);
    }

    /// Verbose fetch logging level, from the cached override or `BUN_CONFIG_VERBOSE_FETCH`.
    pub fn get_verbose_fetch(&self) -> bun_http::HTTPVerboseLevel {
        use bun_http::HTTPVerboseLevel as L;
        if let Some(v) = self.default_verbose_fetch.get() {
            // Note: field is `Option<u8>` until the b2-cycle widens it;
            // map ordinals back.
            return match v {
                1 => L::Headers,
                2 => L::Curl,
                _ => L::None,
            };
        }
        // SAFETY: `transpiler.env` is set during init and live for VM lifetime.
        if let Some(verbose_fetch) = self.env_loader().get(b"BUN_CONFIG_VERBOSE_FETCH") {
            if verbose_fetch == b"true" || verbose_fetch == b"1" {
                self.default_verbose_fetch.set(Some(1));
                return L::Headers;
            } else if verbose_fetch == b"curl" {
                self.default_verbose_fetch.set(Some(2));
                return L::Curl;
            }
        }
        self.default_verbose_fetch.set(Some(0));
        L::None
    }

    /// Interns a MIME type string against the static common-type set.
    pub fn mime_type(&self, str_: &[u8]) -> Option<bun_http::MimeType::MimeType> {
        bun_http::MimeType::by_name_static(str_)
    }

    /// Applies env-derived runtime settings and adopts `NODE_CHANNEL_FD` for IPC.
    pub fn load_extra_env(&self) {
        let map = &self.transpiler.get().env().map;

        if map.get(b"BUN_SHOW_BUN_STACKFRAMES").is_some() {
            self.hide_bun_stackframes.set(false);
        }

        if bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER::get()
            .unwrap_or(false)
        {
            self.transpiler_store.enabled.set(false);
        }

        // `Loader::load_process` skips these, so read them from the process environment.
        // A worker has no process.send().
        if self.is_main_thread() {
            if let Some(fd_s) = bun_core::env_var::NODE_CHANNEL_FD.get() {
                let advanced = bun_core::env_var::NODE_CHANNEL_SERIALIZATION_MODE
                    .get()
                    .is_some_and(|v| bun_core::strings::eql(v, b"advanced"));
                match bun_core::fmt::parse_int::<i32>(fd_s, 10)
                    .ok()
                    .filter(|&n| n >= 0)
                {
                    Some(fd) => self.pending_ipc.set(Some(PendingIpc {
                        fd: bun_sys::Fd::from_crt(fd),
                        advanced,
                        v8: bun_core::env_var::BUN_CHANNEL_V8.get().is_some(),
                    })),
                    None => bun_core::warn!(
                        "Failed to parse IPC channel number '{}'",
                        bstr::BStr::new(fd_s)
                    ),
                }
            }
        }

        if bun_watcher::dependencies::is_reporting()
            && (self.env_loader()).has_set_no_clear_terminal_on_reload(false)
        {
            bun_watcher::dependencies::notify(bun_watcher::dependencies::Notice::KeepScreen);
        }

        // Node.js checks if this is set to "1" and no other value
        if let Some(value) = map.get(b"NODE_PRESERVE_SYMLINKS") {
            (self.transpiler).with_mut(|t| t.resolver.opts.preserve_symlinks = value == b"1");
        }

        if let Some(gc_level) = map.get(b"BUN_GARBAGE_COLLECTOR_LEVEL") {
            // Reuse this flag for other things to avoid unnecessary hashtable
            // lookups on start for obscure flags which we do not want others to
            // depend on.
            #[cfg(unix)]
            if map.get(b"BUN_FEATURE_FLAG_FORCE_WAITER_THREAD").is_some() {
                bun_spawn::process::WaiterThread::set_should_use_waiter_thread();
            }
            // Only allowed for testing
            if map.get(b"BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING").is_some() {
                ModuleLoader::set_is_allowed_to_use_internal_testing_apis(true);
                if !pretends_to_be_node() {
                    bun_resolve_builtins::set_expose_internals_enabled(true);
                }
            }
            if gc_level == b"1" {
                self.aggressive_garbage_collection.set(GCLevel::Mild);
                has_bun_garbage_collector_flag_enabled
                    .store(true, core::sync::atomic::Ordering::Relaxed);
            } else if gc_level == b"2" {
                self.aggressive_garbage_collection.set(GCLevel::Aggressive);
                has_bun_garbage_collector_flag_enabled
                    .store(true, core::sync::atomic::Ordering::Relaxed);
            }
            if let Some(value) = map.get(b"BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT") {
                match bun_core::fmt::parse_int::<usize>(value, 10).ok() {
                    Some(limit) => {
                        SYNTHETIC_ALLOCATION_LIMIT
                            .store(limit, core::sync::atomic::Ordering::Relaxed);
                        STRING_ALLOCATION_LIMIT.store(limit, core::sync::atomic::Ordering::Relaxed);
                    }
                    None => bun_core::Output::panic(format_args!(
                        "BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT must be a positive integer"
                    )),
                }
            }
        }
    }

    /// Routes an unhandled promise rejection to the configured handler, bumping the unhandled-error counter.
    pub fn unhandled_rejection(
        &self,
        global_object: &JSGlobalObject,
        reason: JSValue,
        promise: JSValue,
    ) {
        // Reported as it happens: it belongs to the context that is current.
        let owner = Bun__ModuleGraph__rejecting(global_object);
        self.unhandled_rejection_owned(global_object, reason, promise, owner);
    }

    /// `unhandled_rejection` for a caller that read the rejection itself and goes on: the macro
    /// runner, which hands it to its caller as a build error. Each call site is counted in
    /// test/internal/source-lints/keep-alive-report.inventory.json.
    pub fn unhandled_rejection_keep_alive(
        &self,
        global_object: &JSGlobalObject,
        reason: JSValue,
        promise: JSValue,
    ) {
        let owner = Bun__ModuleGraph__rejecting(global_object);
        self.unhandled_rejection_impl(global_object, reason, promise, owner, Unhandled::KeepAlive);
    }

    /// `owner`: the `Bun.ModuleGraph` in whose context the promise was rejected (its `onError`
    /// takes it), or null. The tracker queue reports after the fact, so it decided when it happened.
    pub fn unhandled_rejection_owned(
        &self,
        global_object: &JSGlobalObject,
        reason: JSValue,
        promise: JSValue,
        owner: JSValue,
    ) {
        self.unhandled_rejection_impl(global_object, reason, promise, owner, Unhandled::Exit);
    }

    fn unhandled_rejection_impl(
        &self,
        global_object: &JSGlobalObject,
        reason: JSValue,
        promise: JSValue,
        owner: JSValue,
        unhandled: Unhandled,
    ) {
        use bun_options_types::schema::api::UnhandledRejections as Mode;

        if self.is_shutting_down() || !self.script_allowed() || reason.is_termination_exception() {
            bun_core::debug_warn!("unhandledRejection during shutdown.");
            return;
        }

        if owner.is_cell()
            && Bun__ModuleGraph__handleUnhandledRejection(global_object, reason, owner)
        {
            let _ = self.event_loop().drain_microtasks();
            return;
        }

        if isBunTest.load(core::sync::atomic::Ordering::Relaxed) {
            if self.is_running_vitest_entry.get()
                && Bun__handleUnhandledRejection(global_object, reason, promise) > 0
            {
                let _ = self.event_loop().drain_microtasks();
                return;
            }
            self.unhandled_error_counter.update(|n| n + 1);
            (self.on_unhandled_rejection.get())(self, global_object, reason);
            return;
        }

        // Each arm drains microtasks on exit — hoisted into a closure.
        let drain = |this: &Self| {
            let _ = this.event_loop().drain_microtasks();
        };
        // Wrapper over the `Bun__handleUnhandledRejection` FFI call (returns
        // whether a JS handler claimed it). Captures `global_object` / `reason`
        // / `promise` so the six branches below stay concise.
        let handle_unhandled =
            || -> bool { Bun__handleUnhandledRejection(global_object, reason, promise) > 0 };
        let emit_warning = |this: &Self| {
            let r = jsc::from_js_host_call_generic(global_object, || {
                Bun__promises__emitUnhandledRejectionWarning(global_object, reason, promise)
            });
            if let Err(e) = r {
                let exc = global_object.take_exception(e);
                // `exc` is already the exception's value; report it directly.
                let _ = this.uncaught_exception(global_object, exc, false);
            }
        };

        match self.unhandled_rejections_mode() {
            Mode::Bun => {
                if handle_unhandled() {
                    return;
                }
                if self.has_uncaught_exception_handler(global_object, false)
                    || Bun__observesUncaughtExceptions(global_object)
                {
                    let wrapped = unhandled_rejection_as_uncaught_error(global_object, reason);
                    let _ = self.uncaught_exception_impl(global_object, wrapped, true, unhandled);
                    drain(self);
                    return;
                }
                if unhandled == Unhandled::Exit && self.unhandled_report_ends_the_run() {
                    self.print_fatal_report(global_object, reason);
                    self.exit_after_fatal_report(global_object);
                }
            }
            Mode::None => {
                let _ = handle_unhandled();
                drain(self);
                return; // ignore the unhandled rejection
            }
            Mode::Warn => {
                let _ = handle_unhandled();
                emit_warning(self);
                drain(self);
                return;
            }
            Mode::WarnWithErrorCode => {
                let handled = handle_unhandled();
                if !handled {
                    emit_warning(self);
                    self.exit_handler.exit_code.set(1);
                }
                drain(self);
                if handled {
                    return;
                }
                return;
            }
            Mode::Strict => {
                let wrapped = unhandled_rejection_as_uncaught_error(global_object, reason);
                let _ = self.uncaught_exception_impl(global_object, wrapped, true, unhandled);
                let handled = handle_unhandled();
                if !handled {
                    emit_warning(self);
                }
                drain(self);
                return;
            }
            Mode::Throw => {
                if handle_unhandled() {
                    drain(self);
                    return;
                }
                let wrapped = unhandled_rejection_as_uncaught_error(global_object, reason);
                let _ = self.uncaught_exception_impl(global_object, wrapped, true, unhandled);
                drain(self);
                return;
            }
        }
        if !self.run_goes_on_after_report(unhandled) {
            self.unhandled_error_counter.update(|n| n + 1);
        }
        (self.on_unhandled_rejection.get())(self, global_object, reason);
    }

    /// The promise of the latest load of the entry point. `--hot` looks at it on every tick,
    /// long after it has settled and the module loader has let go of it.
    pub fn pending_internal_promise(&self) -> Option<&JSInternalPromise> {
        let cell = self.pending_internal_promise.get().get()?.to_cell()?;
        // SAFETY: only the setter below fills the slot. It roots the cell, and once it holds another the stack does.
        Some(unsafe { &*cell.cast() })
    }

    pub fn set_pending_internal_promise(&self, promise: Option<&JSInternalPromise>) {
        self.pending_internal_promise
            .with_mut(|slot| match promise {
                Some(promise) => slot.set(self.global(), promise.to_js()),
                None => slot.clear_without_deallocation(),
            })
    }

    /// After a hot reload, surfaces the entry-point promise's rejection (if any) and re-arms the watcher.
    pub fn report_exception_in_hot_reloaded_module_if_needed(&self) {
        while let Some(promise) = self.pending_internal_promise() {
            match promise.status() {
                crate::js_promise::Status::Pending => break,
                crate::js_promise::Status::Rejected => {
                    if self.pending_internal_promise_reported_at.get()
                        != self.hot_reload_counter.get()
                    {
                        self.pending_internal_promise_reported_at
                            .set(self.hot_reload_counter.get());
                        let global_ref = self.global();
                        let result = promise.result(global_ref.vm());
                        self.unhandled_rejection(global_ref, result, promise.to_js());
                        promise.set_handled();
                    }
                }
                crate::js_promise::Status::Fulfilled => {}
            }

            if !self.hot_reload_deferred.get() {
                break;
            }
            self.reload();
            // This reload wasn't started by a task, so run its microtasks here before the loop sleeps.
            self.tick();
        }
        self.add_main_to_watcher_if_needed();
    }

    /// Adds the main entry point to the file watcher when watch mode is enabled.
    pub fn add_main_to_watcher_if_needed(&self) {
        if let Some(main) = self.main() {
            self.add_to_watcher_if_needed(main);
        }
    }

    /// Adds a file that the module loader has not loaded to the file watcher when watch mode is
    /// enabled.
    pub fn add_to_watcher_if_needed(&self, path: &[u8]) {
        if let Some(watcher) = self.bun_watcher.get() {
            let _ = watcher.add_file_by_path_slow(path);
        }
    }

    /// `bun_resolver` holds the manager as an opaque forward-decl (it cannot
    /// depend on `bun_install`). `bun_jsc` *can*, so cast the opaque back to
    /// the concrete `bun_install::PackageManager` here — the resolver's
    /// `PackageManager` is exactly that struct, just type-erased at a lower
    /// tier.
    ///
    /// Panics when the lazy init fails. Only for `bun:internal-for-testing`'s `parseLockfile`.
    #[inline]
    pub fn package_manager(&self) -> *mut bun_install::PackageManager {
        self.transpiler
            .with_mut(Transpiler::get_package_manager)
            .expect("package manager init")
            .cast()
    }

    /// Starts the process again with the same arguments, as `--watch` does on a change. Emits the
    /// `--watch-kill-signal` JS handlers first, like node. On Windows, this needs the watcher-manager
    /// parent (`bun_sys::windows::become_watcher_manager`). Returns only when the restart failed and
    /// `may_return` is true; the error is printed.
    pub fn restart_process(&self, may_return: bool) {
        crate::posix_signal_handle::emit_watch_kill_signal_before_reload(self.global());
        let should_clear_terminal = !self
            .env_loader()
            .has_set_no_clear_terminal_on_reload(!bun_core::Output::enable_ansi_colors_stdout());
        // execve will not reach on_exit; flush the compile cache here like
        // node's child does via AtExit(FlushCompileCache) on every restart.
        crate::node_compile_cache::persist_now();
        bun_core::Output::flush();
        bun_removable_features::removable_body!(HotReload, Abort, {
            bun_core::reload_process(should_clear_terminal, may_return);
        });
        crate::posix_signal_handle::did_not_restart();
    }

    /// Performs a hot reload: re-evaluates the entry point once any pending entry-point load settles.
    pub(crate) fn reload(&self) {
        if self.hot_reload.get() == HotReload::Watch {
            // Watch reload replaces the process: never defer on a pending
            // entry promise (node restarts regardless of child state).
            self.restart_process(false);
            unreachable!("reload_process returns only when may_return is true");
        }

        if let Some(p) = self.pending_internal_promise() {
            match p.status() {
                crate::js_promise::Status::Pending => {
                    self.hot_reload_deferred.set(true);
                    return;
                }
                crate::js_promise::Status::Rejected => {
                    if self.pending_internal_promise_reported_at.get()
                        != self.hot_reload_counter.get()
                    {
                        self.hot_reload_deferred.set(true);
                        return;
                    }
                }
                crate::js_promise::Status::Fulfilled => {}
            }
        }
        self.hot_reload_deferred.set(false);

        bun_core::debug!("Reloading...");
        let should_clear_terminal = !self
            .env_loader()
            .has_set_no_clear_terminal_on_reload(!bun_core::Output::enable_ansi_colors_stdout());
        if should_clear_terminal {
            bun_core::Output::flush();
            let _unbuffered = bun_core::Output::disable_buffering_scope();
            bun_core::Output::reset_terminal_all();
        }

        if let Some(hooks) = runtime_hooks() {
            // The hook walks the VM's cron-job list and detaches each job from
            // the old global so the new global can re-register them post-reload.
            (hooks.cron_clear_all_reload)();
        }
        // `JSGlobalObject::reload` drains microtasks + collects async + clears
        // the JSC module loader registry.
        self.global().reload().expect("Failed to reload");
        // An unhandled error stops all timers. The next run starts them again, without those of the failed run.
        // On Windows they fire, error or not.
        let timers_ran = self.timers_ran_after_error.take() || cfg!(windows);
        let cancel = if self.unhandled_error_counter.take() == 0 {
            CancelHotRunTimers::None
        } else {
            self.hot_run_failed.set(true);
            self.exit_handler.exit_code.set(0);
            if timers_ran {
                CancelHotRunTimers::Intervals
            } else {
                CancelHotRunTimers::All
            }
        };
        if let Some(hooks) = runtime_hooks() {
            (hooks.end_hot_run_timers)(self, cancel);
        }
        self.hot_reload_counter.update(|n| n + 1);
        // reload_entry_point() stores into pending_internal_promise whenever it returns a promise.
        if let Err(err) = self.reload_entry_point(self.main()) {
            let _ = self.reject_failed_load(err);
        }
    }

    /// Sets the entry promise to a rejected promise when a load fails without returning one.
    #[cold]
    pub fn reject_failed_load(&self, err: crate::CrateError) -> JsResult<&JSInternalPromise> {
        use crate::LogJsc as _;
        let global = self.global();
        let reason = if global.has_exception() {
            Err(jsc::JsError::Thrown)
        } else if let Some(log) = self.log_mut().filter(|log| log.has_errors()) {
            let reason = log.to_js(global, format_args!("Failed to load"));
            log.reset();
            reason
        } else {
            Ok(global.create_error_instance(format_args!(
                "Could not load the entry point: {}",
                err.name(),
            )))
        };
        let rejected = match reason {
            Ok(reason) => Ok(crate::JSPromise::rejected_promise(global, reason)),
            Err(thrown) => crate::JSPromise::rejected_promise_with_caught_exception(global, thrown),
        };
        let rejected = rejected?;
        // The run loop reports the entry promise's rejection, so keep it out of the unhandled rejection tracker.
        rejected.set_handled();
        self.set_pending_internal_promise(Some(rejected));
        Ok(rejected)
    }

    /// Returns whether the list had been kept for this run.
    pub fn end_preloads(&self) -> bool {
        self.is_in_preload.set(false);
        crate::compiled_program::did_run_preloads(self.global());
        self.preloads_kept_for_reload.take()
    }

    /// Returns the next debugger async-task id, or 0 when no debugger is attached.
    pub(crate) fn next_async_task_id(&self) -> u64 {
        let Some(debugger) = self.debugger.get() else {
            return 0;
        };
        debugger.next_debugger_id.update(|id| id.wrapping_add(1));
        debugger.next_debugger_id.get()
    }

    /// Ticks the event loop until no tasks keep it alive.
    pub fn wait_for_tasks(&self) {
        while self.is_event_loop_alive() {
            self.event_loop().tick();
            if self.is_event_loop_alive() {
                self.auto_tick();
            }
        }
    }

    /// Note: shares ~90% with [`init`]; the differences are (a) the
    /// transpiler is built without `Config::configureTransformOptionsForBunVM`,
    /// (b) `standalone_module_graph` is mandatory and propagated into the
    /// resolver, (c) `configureLinkerWithAutoJSX(false)` instead of
    /// `configureLinker()`. Rather than re-open-code the 80-line struct init,
    /// we route through [`init`] and patch the deltas.
    pub fn init_with_module_graph(
        log: *mut bun_ast::Log,
        opts: Options,
    ) -> crate::CrateResult<&'static VirtualMachine> {
        let graph = opts.graph.expect("init_with_module_graph requires graph");
        let init_opts = InitOptions {
            transform_options: opts.args,
            graph: Some(graph),
            env_loader: opts.env_loader,
            smol: opts.smol,
            mini_mode: opts.smol,
            eval_mode: false,
            is_main_thread: opts.is_main_thread,
            argv: opts.argv,
            ..Default::default()
        };
        let vm = Self::init(log, init_opts)?;
        vm.transpiler
            .with_mut(|t| t.resolver.standalone_module_graph = Some(graph));
        vm.let_heap_take_initial_module_graph(graph);
        // Avoid reading from tsconfig.json & package.json when in standalone mode
        vm.transpiler
            .with_mut(|t| t.configure_linker_with_auto_jsx(false));
        IS_SMOL_MODE.store(opts.smol, core::sync::atomic::Ordering::Relaxed);
        Ok(vm)
    }

    /// Note: takes `&WebWorker` (not `&mut`) — the worker thread may only
    /// hold a shared reference to its `WebWorker` (the parent / main thread
    /// concurrently observes it; see `web_worker.rs` worker-thread `&self`
    /// note). All accesses on `worker` here are read-only.
    pub(crate) fn init_worker(
        worker: &crate::web_worker::WebWorker,
        log: *mut bun_ast::Log,
        opts: Options,
    ) -> crate::CrateResult<&'static VirtualMachine> {
        let init_opts = InitOptions {
            transform_options: opts.args,
            graph: opts.graph,
            env_loader: opts.env_loader,
            smol: opts.smol,
            eval_mode: opts.eval,
            is_main_thread: false,
            // The global is created with the worker's messaging proxy, context id
            // and `mini` so the C++ ZigGlobalObject is born with its options wired.
            worker_ptr: worker.messaging_proxy(),
            context_id: Some(worker.execution_context_id() as i32),
            mini_mode: worker.mini(),
            node_worker_timing: worker.node_timing(),
            ..Default::default()
        };
        // Route through
        // [`init`] (which already wires console / event-loop / global / jsc_vm
        // / RuntimeHooks) and then patch the worker-specific fields.
        let vm = Self::init(log, init_opts)?;
        vm.worker.set(Some(
            std::ptr::from_ref::<crate::web_worker::WebWorker>(worker).cast(),
        ));
        if worker.arm_test_gate() {
            vm.handle.arm_test_gate();
        }
        vm.hot_reload.set(worker.hot_reload());
        vm.transpiler.with_mut(|t| {
            // Without it `/$bunfs/...` specifiers resolve against the real filesystem.
            t.resolver.standalone_module_graph = opts.graph;
            if opts.graph.is_none() {
                t.configure_linker();
            } else {
                t.configure_linker_with_auto_jsx(false);
            }
        });
        Ok(vm)
    }

    /// Creates a `VirtualMachine` configured for the bake (dev server) runtime.
    pub fn init_bake(
        log: *mut bun_ast::Log,
        opts: Options,
    ) -> crate::CrateResult<&'static VirtualMachine> {
        let init_opts = InitOptions {
            transform_options: opts.args,
            env_loader: opts.env_loader,
            smol: opts.smol,
            mini_mode: opts.smol,
            eval_mode: false,
            is_main_thread: opts.is_main_thread,
            argv: opts.argv,
            ..Default::default()
        };
        // Note: shares the console / log / event-loop wiring with `init`;
        // the only delta is the global is created via `BakeCreateProdGlobal`
        // instead of `ZigGlobalObject__create`. Route through `init` then
        // swap the global.
        let vm = Self::init(log, init_opts)?;
        let new_global = BakeCreateProdGlobal();
        vm.global.0.set(new_global);
        VMHolder::set_cached_global_object(Some(new_global));
        vm.regular_event_loop.copy_global_from(vm);
        vm.jsc_vm.0.set(vm.global().vm().as_mut_ptr());
        uws::Loop::get()
            .internal_loop_data
            .jsc_vm
            .set(vm.jsc_vm.get().cast());
        vm.event_loop().ensure_waker();
        if opts.smol {
            // SAFETY: process-global written once at startup.
            IS_SMOL_MODE.store(true, core::sync::atomic::Ordering::Relaxed);
        }
        Ok(vm)
    }

    /// Whether what is made of a file on disk is static code (`ResolvedSource::is_static`). A standalone executable is
    /// stored in itself, so to it a file on disk is not part of the program. A test run is compiled in place from such files.
    pub fn is_file_on_disk_static(in_standalone_executable: bool, path: &[u8]) -> bool {
        let runs_tests_in_place = isBunTest.load(core::sync::atomic::Ordering::Relaxed)
            && crate::compiled_program::Bun__AOT__allowsCodeFromDisk()
            && bun_core::code_generation_from_strings_by_flags()
                != bun_core::CodeGenerationFromStrings::Strict;
        (!in_standalone_executable || runs_tests_in_place) && !path.starts_with(b"data:")
    }

    /// Builds a `ResolvedSource` backed by a ref-counted copy of `code` interned in the VM's ref-string map.
    pub fn ref_counted_resolved_source(
        &self,
        ast: crate::resolved_source::PrintedAst,
        code: &[u8],
        specifier: &bun_core::String,
        source_url: &[u8],
    ) -> Result<ResolvedSource, StringTooLong> {
        // refCountedString will panic if the code is empty
        if code.is_empty() {
            return Ok(ResolvedSource {
                source_url: specifier.create_if_different(source_url),
                ..ResolvedSource::printed(ast, Default::default())
            });
        }
        let source = bun_core::String::adopt_wtf_impl(self.ref_counted_string(code)?.into_raw());
        Ok(ResolvedSource {
            source_url: specifier.create_if_different(source_url),
            ..ResolvedSource::printed(ast, source)
        })
    }

    /// Interns `input` as Latin-1 for as long as the VM lives.
    pub fn ref_counted_string(&self, input: &[u8]) -> Result<bun_core::WTFString, StringTooLong> {
        use bun_collections::zig_hash_map::MapEntry as Entry;
        jsc::mark_binding();
        debug_assert!(!input.is_empty());
        let hash = bun_hash::XxHash32::hash(0, input);
        self.ref_strings
            .with_mut(|ref_strings| match ref_strings.entry(hash) {
                Entry::Occupied(o) => Ok(o.get().clone()),
                Entry::Vacant(_) if input.len() > bun_core::String::max_length() => {
                    Err(StringTooLong)
                }
                Entry::Vacant(v) => {
                    let string = bun_core::String::clone_latin1(input).into_wtf();
                    let string = string.unwrap_or_else(|| bun_core::out_of_memory());
                    Ok(v.insert(string).clone())
                }
            })
    }

    // Note: `flags` is a runtime arg —
    // `FetchFlags` would need `ConstParamTy` (unstable derive on the enum's
    // owning module) to be a const generic; the only branches are cheap
    // equality tests so the runtime form is fine.
    #[inline(never)]
    pub(crate) fn fetch_without_on_load_plugins(
        jsc_vm: &VirtualMachine,
        global_object: &JSGlobalObject,
        specifier: &bun_core::String,
        referrer: &bun_core::String,
        loader: Option<bun_ast::Loader>,
        log: &mut bun_ast::Log,
        flags: FetchFlags,
    ) -> crate::CrateResult<ResolvedSource> {
        debug_assert!(VirtualMachine::is_loaded());

        if let Some(resolved) =
            ModuleLoader::__bun_fetch_builtin_module(jsc_vm, global_object, specifier)
        {
            return Ok(resolved);
        }

        let specifier_clone = specifier.to_utf8();
        let referrer_clone = referrer.to_utf8();

        let mut virtual_source_to_use: Option<bun_ast::Source> = None;
        // The blob crosses
        // the bundler↔runtime boundary as an erased `OpaqueBlob`; deinit goes
        // through the same `VmLoaderCtx` that produced it.
        struct BlobDeinit(
            Option<bun_bundler::options::OpaqueBlob>,
            bun_bundler::options::VmLoaderCtx,
        );
        impl Drop for BlobDeinit {
            fn drop(&mut self) {
                if let Some(blob) = self.0.take() {
                    self.1.blob_deinit(blob);
                }
            }
        }
        // SAFETY: `jsc_vm` outlives this stack frame.
        let loader_ctx = unsafe {
            bun_bundler::options::VmLoaderCtx::new(
                bun_bundler::options::VmLoaderCtxKind::Runtime,
                std::ptr::from_ref::<VirtualMachine>(jsc_vm).cast_mut(),
            )
        };
        let mut blob_to_deinit = BlobDeinit(None, loader_ctx);
        let lr = match bun_bundler::options::get_loader_and_virtual_source(
            specifier_clone.slice(),
            &loader_ctx,
            &mut virtual_source_to_use,
            &mut blob_to_deinit.0,
            None,
        ) {
            Ok(lr) => lr,
            Err(_) => return Err(crate::CrateError::ModuleNotFound),
        };
        let module_type = lr
            .package_json
            .map(|pkg| pkg.module_type)
            .unwrap_or(bun_bundler::options::ModuleType::Unknown);

        // A drop-guard so both the normal and error paths reset the arena on
        // the right edge.
        struct ArenaReset<'a>(&'a VirtualMachine, bool);
        impl Drop for ArenaReset<'_> {
            fn drop(&mut self) {
                if self.1 {
                    self.0.module_loader.reset_arena();
                }
            }
        }
        let mut guard = ArenaReset(jsc_vm, flags != FetchFlags::PrintSource);

        let extra = ModuleLoader::TranspileExtra {
            is_commonjs_require: false,
            path: lr.path,
            loader: Cell::new(loader.or(lr.loader).unwrap_or(if lr.is_main {
                bun_ast::Loader::Js
            } else {
                bun_ast::Loader::File
            })),
            module_type: Cell::new(module_type),
        };
        let args = ModuleLoader::TranspileArgs {
            specifier: lr.specifier,
            referrer: referrer_clone.slice(),
            input_specifier: specifier,
            log: std::ptr::from_mut::<bun_ast::Log>(log),
            virtual_source: lr.virtual_source,
            global_object,
            flags,
            extra: &extra,
        };
        // SAFETY: `log` outlives the call.
        let result = unsafe { ModuleLoader::__bun_transpile_source_code(guard.0, &args) };
        if result.is_err() && flags == FetchFlags::PrintSource {
            guard.1 = true; // errdefer
        }
        // `blob_to_deinit` drop guard fires here.
        result
    }

    /// Note: `is_a_file_path` is a runtime
    /// arg to avoid duplicating the body for both monomorphizations.
    pub(crate) fn _resolve<'r>(
        &self,
        ret: &mut ResolveFunctionResult<'r>,
        specifier: &'r [u8],
        source: &[u8],
        is_esm: bool,
        is_a_file_path: bool,
        global_cache: bun_resolver::GlobalCache,
    ) -> crate::CrateResult<()> {
        use bun_js_parser::Macro;
        use bun_options_types::node_module_flags;
        use bun_resolver::{ResultUnion, node_fallbacks};

        // `Runtime.Runtime.Imports.{alt_name, Name}` are both `"bun:wrap"`
        // (see js_parser/runtime.rs).
        if bun_paths::basename(specifier) == b"bun:wrap" {
            ret.path = b"bun:wrap";
            return Ok(());
        }
        if specifier.starts_with(Macro::NAMESPACE_WITH_COLON) {
            ret.path = specifier;
            return Ok(());
        }
        if specifier.starts_with(node_fallbacks::IMPORT_PATH) {
            ret.path = specifier;
            return Ok(());
        }
        if let Some(result) = ModuleLoader::HardcodedModule::Alias::get(
            specifier,
            bun_ast::Target::Bun,
            ModuleLoader::alias_cfg(),
        ) {
            ret.path = result.path.as_bytes();
            return Ok(());
        }
        if self.module_loader.eval_source.get().is_some()
            && (specifier.ends_with(bun_paths::path_literal!("/[eval]").as_bytes())
                || specifier.ends_with(bun_paths::path_literal!("/[stdin]").as_bytes()))
        {
            ret.path = specifier;
            return Ok(());
        }
        if let Some(blob_id) = specifier.strip_prefix(b"blob:".as_slice()) {
            // `WebCore.ObjectURLRegistry` lives in `bun_runtime`; routed
            // through [`RuntimeHooks::has_blob_url`].
            let has = runtime_hooks()
                .map(|h| (h.has_blob_url)(blob_id))
                .unwrap_or(false);
            if has {
                ret.path = specifier;
                return Ok(());
            }
            return Err(crate::CrateError::ModuleNotFound);
        }

        let preserves_symlinks_of_main = (source == MAIN_FILE_NAME
            && self.main() == Some(specifier))
        .then(|| {
            node_module_flags::PRESERVE_SYMLINKS_MAIN.load(core::sync::atomic::Ordering::Relaxed)
        });
        if preserves_symlinks_of_main == Some(true)
            && bun_sys::stat(&bun_core::ZBox::from_bytes(specifier))
                .is_ok_and(|stat| !bun_sys::S::ISDIR(stat.st_mode as _))
        {
            ret.path = specifier;
            return Ok(());
        }

        let is_special_source = source == MAIN_FILE_NAME || Macro::is_macro_path(source);
        let mut query_string: &[u8] = b"";
        let normalized_specifier = normalize_specifier_for_resolution(specifier, &mut query_string);
        let top_level_dir = self.top_level_dir();
        let source_to_use: &[u8] = if !is_special_source {
            if is_a_file_path {
                bun_resolver::fs::PathName::init(source).dir_with_trailing_slash()
            } else {
                source
            }
        } else {
            top_level_dir
        };

        let is_shared = self.transpiler.get().options.defers_requires
            && self.transpiler.get().resolver.custom_dir_paths.is_none()
            && self.transpiler.get().options.macro_remap.count() == 0
            && !self.finds_entry_points_by_path
            && self.has_mutated_built_in_extensions.get() == 0
            && self.commonjs_custom_extensions.get().len() == 0
            && bun_paths::is_absolute(source_to_use);
        let shared =
            is_shared.then(|| SharedResolution::new(source_to_use, normalized_specifier, is_esm));
        if let Some(path) = shared.as_ref().and_then(SharedResolution::get) {
            (ret.path, ret.query_string) = (path, query_string);
            return Ok(());
        }

        // A `loop`
        // returning the resolver result; `retry_on_not_found` is consumed on
        // the first miss.
        let mut retry_on_not_found = bun_paths::is_absolute(source_to_use);
        let bust_dir_cache =
            |dir: &[u8]| self.transpiler.with_mut(|t| t.resolver.bust_dir_cache(dir));
        let result: bun_resolver::Result = loop {
            let import_kind = if is_esm {
                bun_ast::ImportKind::Stmt
            } else {
                bun_ast::ImportKind::Require
            };
            match self.transpiler.with_mut(|t| {
                let preserve_symlinks = t.resolver.opts.preserve_symlinks;
                t.resolver.opts.preserve_symlinks =
                    preserves_symlinks_of_main.unwrap_or(preserve_symlinks);
                let result = t.resolver.resolve_and_auto_install(
                    source_to_use,
                    normalized_specifier,
                    import_kind,
                    global_cache,
                );
                t.resolver.opts.preserve_symlinks = preserve_symlinks;
                result
            }) {
                ResultUnion::Success(r) => break r,
                ResultUnion::Failure(e) => return Err(e.into()),
                ResultUnion::NotFound => {
                    // Not found on disk. Look it up in the executable.
                    if (self.transpiler)
                        .with_mut(|t| core::mem::take(&mut t.resolver.resolves_for_code_from_disk))
                    {
                        continue;
                    }
                    if !retry_on_not_found {
                        if let Some(chai) = self.resolve_chai_next_to_vitest(
                            normalized_specifier,
                            source_to_use,
                            import_kind,
                        ) {
                            break chai;
                        }
                        return Err(crate::CrateError::ModuleNotFound);
                    }
                    retry_on_not_found = false;

                    let path = bun_resolver::path_of_specifier(normalized_specifier, import_kind);
                    let bust_parent_from = |base: &[u8]| {
                        let parts = [top_level_dir, base, &path, b".."];
                        bust_dir_cache(&bun_paths::Path::resolve(&parts))
                    };
                    let busted = if bun_paths::is_absolute(normalized_specifier) {
                        // `load_as_file` caches the listing under the specifier's own slashes, so bust that key too.
                        let as_spelled = bun_paths::dirname_or_root(normalized_specifier);
                        bust_dir_cache(as_spelled) | bust_parent_from(source_to_use)
                    } else {
                        let mut busted_working_directory = false;
                        // The folder of a module of an executable stands for a folder on disk, and that is where the resolver has looked.
                        let is_in_executable =
                            bun_options_types::standalone_path::is_bun_standalone_file_path(
                                source_to_use,
                            );
                        let folder_on_disk = match self.standalone_module_graph {
                            Some(graph) if is_in_executable => {
                                let root = graph.root_on_disk();
                                let base = root.as_deref().unwrap_or(top_level_dir);
                                let mut folders = graph
                                    .directories_of_importer(source_to_use, base)
                                    .into_iter();
                                let found = self.transpiler.with_mut(|t| {
                                    folders.find(|it| {
                                        t.resolver.read_dir_info_ignore_error(it).is_some()
                                    })
                                });
                                // From there the resolver has gone on to the working directory.
                                if found.is_some() {
                                    busted_working_directory = bust_parent_from(top_level_dir);
                                }
                                Some(found.unwrap_or_else(|| top_level_dir.to_vec()))
                            }
                            _ => None,
                        };
                        bust_parent_from(folder_on_disk.as_deref().unwrap_or(source_to_use))
                            || busted_working_directory
                    };

                    // Only re-query if we previously had something cached.
                    if busted {
                        continue;
                    }
                    return Err(crate::CrateError::ModuleNotFound);
                }
            }
        };

        if !self.macro_mode.get() {
            self.has_any_macro_remappings.set(
                self.has_any_macro_remappings.get()
                    || self.transpiler.get().options.macro_remap.count() > 0,
            );
        }
        ret.query_string = query_string;
        let result_path = result
            .path_const()
            .ok_or(crate::CrateError::ModuleNotFound)?;
        ret.path = result_path.text;
        if let Some(shared) = shared
            && (self.transpiler.get().resolver.findings)
                .folder_with_unreadable_package_json
                .is_none()
        {
            shared.set(ret.path);
        }
        if self.finds_entry_points_by_path
            && let Some(entry) = crate::compiled_program::find_entry_point_by_source_path(ret.path)
        {
            ret.path = crate::compiled_program::module_key(entry);
        }

        Ok(())
    }

    /// `import { assert } from "vitest"` imports "chai". pnpm links it next to vitest, not into the project's node_modules.
    fn resolve_chai_next_to_vitest(
        &self,
        specifier: &[u8],
        source_dir: &[u8],
        kind: bun_ast::ImportKind,
    ) -> Option<bun_resolver::Result<'static>> {
        use bun_resolver::{GlobalCache, ResultUnion};
        if specifier != b"chai" || !self.transpiler.get().options.rewrite_jest_for_tests {
            return None;
        }
        let resolve = |dir, name| {
            let global_cache = GlobalCache::disable;
            match (self.transpiler).with_mut(|t| {
                t.resolver
                    .resolve_and_auto_install(dir, name, kind, global_cache)
            }) {
                ResultUnion::Success(found) => Some(found),
                _ => None,
            }
        };
        let vitest = resolve(source_dir, b"vitest/package.json")?;
        let vitest_dir =
            bun_resolver::fs::PathName::init(vitest.path_const()?.text).dir_with_trailing_slash();
        resolve(vitest_dir, b"chai")
    }

    /// Whether the importing module at `source` is a file that the executable loaded from disk.
    fn is_code_from_disk(&self, source: &[u8]) -> bool {
        let graph = self.standalone_module_graph;
        let program = graph.and_then(|graph| graph.compiled_program());
        program.is_some_and(|program| {
            program.allows_code_from_disk
                && !program.preserves_source_paths
                && bun_paths::is_absolute(source)
                && !bun_options_types::standalone_path::is_bun_standalone_file_path(source)
        })
    }

    /// Module-resolution core: resolves `specifier` relative to `source`, with
    /// path-length checks when `IS_A_FILE_PATH`. `Ok(Err(value))` is a
    /// resolution failure to be thrown/rejected with `value`.
    pub fn resolve_maybe_needs_trailing_slash<const IS_A_FILE_PATH: bool>(
        global: &JSGlobalObject,
        specifier: &bun_core::String,
        source: &bun_core::String,
        mut query_string: Option<&mut bun_core::String>,
        mode: ResolveMode,
    ) -> JsResult<Result<bun_core::String, JSValue>> {
        if let Some(resolved) = Self::resolve_with_on_resolve::<IS_A_FILE_PATH>(
            global,
            specifier,
            source,
            query_string.as_deref_mut(),
            mode,
            false,
        )? {
            return Ok(resolved);
        }
        Self::resolve_without_on_resolve::<IS_A_FILE_PATH>(
            global,
            specifier,
            source,
            query_string,
            mode,
            global.bun_vm().transpiler.get().resolver.opts.global_cache,
        )
    }

    /// `None` when no `onResolve` claims `specifier`, or `same_is_no_answer` is set and it returns `specifier` unchanged.
    pub(crate) fn resolve_with_on_resolve<const IS_A_FILE_PATH: bool>(
        global: &JSGlobalObject,
        specifier: &bun_core::String,
        source: &bun_core::String,
        query_string: Option<&mut bun_core::String>,
        mode: ResolveMode,
        same_is_no_answer: bool,
    ) -> JsResult<Option<Result<bun_core::String, JSValue>>> {
        let answer = match run_on_resolve(global, specifier, source, IS_A_FILE_PATH, mode)? {
            None => return Ok(None),
            Some(Err(error)) => return Ok(Some(Err(error))),
            Some(Ok(answer)) => answer,
        };
        if same_is_no_answer && answer.eql(specifier) {
            return Ok(None);
        }
        if let Some(name) = global.resolve_virtual_module(&answer, source) {
            return Ok(Some(Ok(name)));
        }
        // A bare name that `onLoad` could serve might also be a registry package. If `onResolve` claims
        // it too, it's the plugin's own name, so don't auto-install it.
        let answer_utf8 = answer.to_utf8();
        let is_bare = bun_resolver::is_package_path(&answer_utf8)
            && ModuleLoader::on_load_namespace_and_path(&answer_utf8)
                .is_some_and(|(namespace, _)| namespace.is_empty());
        drop(answer_utf8);
        let is_own = is_bare
            && (answer.eql(specifier)
                || match run_on_resolve(global, &answer, source, IS_A_FILE_PATH, mode)? {
                    None => false,
                    Some(Ok(_)) => true,
                    Some(Err(error)) => return Ok(Some(Err(error))),
                });
        let global_cache = if is_own {
            bun_resolver::GlobalCache::disable
        } else {
            global.bun_vm().transpiler.get().resolver.opts.global_cache
        };
        let resolved = Self::resolve_without_on_resolve::<IS_A_FILE_PATH>(
            global,
            &answer,
            source,
            query_string,
            mode,
            global_cache,
        )?;
        // Not on disk: either an `onLoad` serves it, or nothing is loaded and the callback's absolute path stands, like the answer of a resolve hook in Node.js.
        if resolved.is_err() {
            let stands = mode.only_resolves() && bun_paths::is_absolute(&answer.to_utf8());
            if stands || global.has_on_load(&answer.to_utf8())? {
                return Ok(Some(Ok(answer)));
            }
        }
        Ok(Some(resolved))
    }

    fn resolve_without_on_resolve<const IS_A_FILE_PATH: bool>(
        global: &JSGlobalObject,
        specifier: &bun_core::String,
        source: &bun_core::String,
        query_string: Option<&mut bun_core::String>,
        mode: ResolveMode,
        global_cache: bun_resolver::GlobalCache,
    ) -> JsResult<Result<bun_core::String, JSValue>> {
        const MAX_LEN: usize = (bun_paths::MAX_PATH_BYTES as f64 * 1.5) as usize;
        // `data:` URLs carry the module source inline and never touch the
        // filesystem, so the path-length cap does not apply to them.
        if IS_A_FILE_PATH && specifier.length() > MAX_LEN && !specifier.starts_with_ascii(b"data:")
        {
            let specifier_utf8 = specifier.to_utf8();
            let source_utf8 = source.to_utf8();
            let import_kind = mode.import_kind();
            let printed = crate::ResolveMessage::fmt(
                specifier_utf8.slice(),
                source_utf8.slice(),
                crate::CrateError::Sys(bun_errno::SystemErrno::ENAMETOOLONG),
                import_kind,
            );
            let msg = bun_ast::Msg {
                data: bun_ast::range_data(None, bun_ast::Range::NONE, printed),
                ..Default::default()
            };
            return Ok(Err(crate::ResolveMessage::create(
                global,
                &msg,
                source_utf8.slice(),
            )?));
        }

        let mut result = ResolveFunctionResult::default();
        let jsc_vm = global.bun_vm();

        // Bare/`node:` builtins: answer from the alias table before paying for UTF-8 copies and the resolver.
        // (Alias names are ASCII, so the Latin-1 bytes are the UTF-8 bytes whenever they can match.)
        if specifier.is_8bit() {
            if let Some(hardcoded) = ModuleLoader::HardcodedModule::Alias::get(
                specifier.latin1(),
                bun_ast::Target::Bun,
                ModuleLoader::alias_cfg(),
            ) {
                return Ok(Ok(
                    if mode == ResolveMode::RequireResolve && hardcoded.node_builtin {
                        specifier.clone()
                    } else {
                        bun_core::String::static_(hardcoded.path.as_bytes())
                    },
                ));
            }
        }

        let specifier_utf8 = specifier.to_utf8();
        let source_utf8 = source.to_utf8();

        if let Some(hardcoded) = ModuleLoader::HardcodedModule::Alias::get(
            specifier_utf8.slice(),
            bun_ast::Target::Bun,
            ModuleLoader::alias_cfg(),
        ) {
            return Ok(Ok(
                if mode == ResolveMode::RequireResolve && hardcoded.node_builtin {
                    specifier.clone()
                } else {
                    bun_core::String::static_(hardcoded.path.as_bytes())
                },
            ));
        }

        // Node's `--expose-internals`.
        if ModuleLoader::exposed_internal_tag(specifier_utf8.slice()).is_some() {
            return Ok(Ok(specifier.clone()));
        }
        if let Some(id) = specifier_utf8.strip_prefix(b"node:")
            && bun_options_types::node_module_flags::EXPOSE_INTERNALS
                .load(core::sync::atomic::Ordering::Relaxed)
            && ModuleLoader::exposed_internal_tag(id).is_some()
        {
            return Ok(Ok(bun_core::String::clone_utf8(id)));
        }

        // (One letter is a Windows drive.)
        if global.has_plugins()
            && ModuleLoader::on_load_namespace_and_path(&specifier_utf8)
                .is_some_and(|(namespace, _)| namespace.len() > 1)
            && global.has_on_load(&specifier_utf8)?
        {
            return Ok(Ok(specifier.clone()));
        }

        if let Some(map) = bun_options_types::node_module_flags::PACKAGE_MAP.get()
            && IS_A_FILE_PATH
            && bun_resolver::is_package_path(&specifier_utf8)
            && !specifier_utf8.starts_with(b"#")
            && !bun_core::strings::contains_char(&specifier_utf8, b':')
            && bun_paths::is_absolute(normalize_source(source_utf8.slice()))
        {
            let map = crate::bun_string_jsc::create_utf8_for_js(global, map)?;
            let referrer = normalize_source(source_utf8.slice());
            let referrer = crate::bun_string_jsc::create_utf8_for_js(global, referrer)?;
            let path = crate::host_fn::from_js_host_call(global, || {
                Bun__resolveWithPackageMap(global, map, specifier, referrer, mode.is_esm())
            })?;
            return Self::resolve_without_on_resolve::<IS_A_FILE_PATH>(
                global,
                &path.to_bun_string(global)?,
                source,
                query_string,
                mode,
                global_cache,
            );
        }

        // Swap in a fresh log so resolver errors don't pollute the VM's main log.
        // `vm.log` is set in `init` and never cleared.
        let old_log: NonNull<bun_ast::Log> = jsc_vm.log.get().expect("vm.log set in init");
        let old_transpiler_log: *mut bun_ast::Log = jsc_vm.transpiler.get().log;
        let mut log = bun_ast::Log::default();
        let log_ptr = &raw mut log;
        jsc_vm.log.set(NonNull::new(log_ptr));
        jsc_vm.transpiler.with_mut(|t| t.set_log(log_ptr));
        if let Some(pm) = jsc_vm.transpiler.get().resolver.package_manager {
            // SAFETY: the `dyn AutoInstaller` is always `PackageManager`
            // (sole impl — see `VirtualMachine::package_manager`).
            unsafe { (*pm.cast::<bun_install::PackageManager>().as_ptr()).log = log_ptr };
        }
        // Note: the restore must fire on every exit
        // (including `?` from `ResolveMessage::create` below), so the VM's
        // `log` cannot be left pointing at the dropped stack `log`.
        struct RestoreLog<'a> {
            vm: &'a VirtualMachine,
            old_log: NonNull<bun_ast::Log>,
            old_transpiler_log: *mut bun_ast::Log,
        }
        impl Drop for RestoreLog<'_> {
            fn drop(&mut self) {
                let jsc_vm = self.vm;
                jsc_vm.log.set(Some(self.old_log));
                jsc_vm.transpiler.with_mut(|t| {
                    t.log = self.old_transpiler_log;
                    t.resolver.log = self.old_log;
                    t.linker.log = self.old_log.as_ptr();
                });
                // `_resolve` may have lazily created the PM with
                // `pm.log = resolver.log` (our stack `log`), so restore even
                // if it was `None` when we swapped.
                if let Some(pm) = jsc_vm.transpiler.get().resolver.package_manager {
                    // SAFETY: sole `dyn AutoInstaller` impl is `PackageManager`.
                    unsafe {
                        (*pm.cast::<bun_install::PackageManager>().as_ptr()).log =
                            self.old_log.as_ptr();
                    }
                }
            }
        }
        let restore = RestoreLog {
            vm: jsc_vm,
            old_log,
            old_transpiler_log,
        };

        jsc_vm.transpiler.with_mut(|t| {
            t.resolver.esm_failure = None;
            t.resolver.findings = Default::default();
        });
        if mode == ResolveMode::Esm {
            let is_from_disk = jsc_vm.is_code_from_disk(source_utf8.slice());
            (jsc_vm.transpiler).with_mut(|t| t.resolver.resolves_for_code_from_disk = is_from_disk);
        }
        let mut resolve_result = jsc_vm._resolve(
            &mut result,
            specifier_utf8.slice(),
            normalize_source(source_utf8.slice()),
            mode.is_esm(),
            IS_A_FILE_PATH,
            global_cache,
        );
        if mode == ResolveMode::Esm {
            (jsc_vm.transpiler).with_mut(|t| t.resolver.resolves_for_code_from_disk = false);
        }
        let findings = &jsc_vm.transpiler.get().resolver.findings;
        let package_with_invalid_main = findings.package_with_invalid_main;
        if let Some(folder) = findings.folder_with_unreadable_package_json {
            resolve_result = Err(crate::CrateError::ModuleNotFound);
            // The next attempt reads the file again.
            (jsc_vm.transpiler).with_mut(|t| t.resolver.bust_dir_cache(folder));
        }
        if let Err(err) = resolve_result {
            let import_kind = mode.import_kind();
            // Find a `.resolve`-metadata msg if the log has one.
            let resolve_msg_index = log
                .msgs
                .iter()
                .position(|m| matches!(m.metadata, bun_ast::Metadata::Resolve(_)));
            let mut msg = match resolve_msg_index {
                Some(i) => log.msgs[i].clone(),
                None => {
                    let printed = crate::ResolveMessage::fmt(
                        specifier_utf8.slice(),
                        source_utf8.slice(),
                        err,
                        import_kind,
                    );
                    bun_ast::Msg {
                        data: bun_ast::range_data(None, bun_ast::Range::NONE, printed.clone()),
                        metadata: bun_ast::Metadata::Resolve(bun_ast::MetadataResolve {
                            specifier: bun_ast::BabyString::r#in(&printed, specifier_utf8.slice()),
                            import_kind,
                            err: bun_ast::Error::ModuleNotFound,
                        }),
                        ..Default::default()
                    }
                }
            };
            // `log` dies with this frame. Deduplicated: `_resolve`'s retry can log a failure twice.
            let mut notes = core::mem::take(&mut msg.notes).into_vec();
            for (i, logged) in log.msgs.iter().enumerate() {
                if Some(i) == resolve_msg_index
                    || !matches!(logged.kind, bun_ast::Kind::Err | bun_ast::Kind::Warn)
                    || notes.iter().any(|note| note.text == logged.data.text)
                {
                    continue;
                }
                notes.push(logged.data.clone());
            }
            // The message is that of `bun run`, which finds the file beside the importer. What helps here is another thing.
            let importer = normalize_source(source_utf8.slice());
            let folder = match IS_A_FILE_PATH {
                true => bun_resolver::fs::PathName::init(importer).dir_with_trailing_slash(),
                false => importer,
            };
            let resolver = &jsc_vm.transpiler.get().resolver;
            if resolver.looks_in_executable_alone(folder, specifier_utf8.slice()) {
                notes.push(bun_ast::Data {
                    text: std::borrow::Cow::Borrowed(
                        b"it isn't in this executable, and a relative path is only looked up there. To embed a file, import it by a constant path or pass it to bun compile as another entry point. For a data file you can also write its folder or its extension in the path, as in \"./data/\" + name or name + \".json\". An absolute path loads a data file from disk.",
                    ),
                    location: None,
                });
            }
            msg.notes = notes.into_boxed_slice();
            let is_entry_url = source_utf8.slice() == MAIN_FILE_NAME
                && bun_options_types::node_module_flags::ENTRY_URL
                    .load(core::sync::atomic::Ordering::Relaxed);
            use bun_resolver::package_json::Status;
            let node_may_know_more = IS_A_FILE_PATH
                && err.name() == "ModuleNotFound"
                && jsc_vm.standalone_module_graph.is_none()
                && resolver.custom_dir_paths.is_none()
                && bun_paths::is_absolute(importer);
            // What an executable has looked up in itself.
            let refusal = (resolver.esm_failure)
                .filter(|_| jsc_vm.standalone_module_graph.is_some())
                .and_then(|status| {
                    Some(match status {
                        Status::InvalidModuleSpecifier => "ERR_INVALID_MODULE_SPECIFIER",
                        Status::InvalidPackageConfiguration => "ERR_INVALID_PACKAGE_CONFIG",
                        Status::InvalidPackageTarget => "ERR_INVALID_PACKAGE_TARGET",
                        Status::Exact
                        | Status::ExactEndsWithStar
                        | Status::Inexact
                        | Status::PackageResolve
                        | Status::ModuleNotFound
                        | Status::UnsupportedDirectoryImport => return None,
                        _ if specifier_utf8.starts_with(b"#") => "ERR_PACKAGE_IMPORT_NOT_DEFINED",
                        _ => "ERR_PACKAGE_PATH_NOT_EXPORTED",
                    })
                });
            let as_url = (node_may_know_more && mode.is_esm())
                .then(|| explain_failure_of_url(&specifier_utf8, importer))
                .flatten();
            let node_error = match as_url {
                Some(error) => Some(error),
                _ if node_may_know_more => jsc_vm.transpiler.with_mut(|t| {
                    let importer = bun_resolver::node_error::Importer {
                        path: importer,
                        is_esm: mode.is_esm(),
                    };
                    t.resolver.explain_failure(&specifier_utf8, importer)
                }),
                _ if is_entry_url => {
                    let path = normalize_specifier_for_resolution(&specifier_utf8, &mut &b""[..]);
                    Some(NodeError::missing_file(path, jsc_vm.top_level_dir()))
                }
                _ => refusal.map(|code| NodeError::new(code, String::new())),
            };
            drop(restore);
            if IS_A_FILE_PATH && bun_watcher::dependencies::is_reporting() {
                crate::hot_reloader::report_missing_dependency(specifier, source);
            }
            let error = crate::ResolveMessage::create(global, &msg, source_utf8.slice())?;
            // Bun does import folders.
            if let Some(node_error) = node_error
                .filter(|it| it.code != "ERR_UNSUPPORTED_DIR_IMPORT" || pretends_to_be_node())
            {
                crate::ResolveMessage::take_over(error, global, node_error, specifier)?;
            }
            return Ok(Err(error));
        }

        if let Some(query) = query_string {
            *query = bun_core::String::clone_utf8(result.query_string);
        }

        let path = bun_core::String::clone_utf8(result.path);
        if let Some(package) = package_with_invalid_main {
            drop(restore);
            let package_json_path = bun_core::String::clone_utf8(package.source.path.text);
            let main = bun_core::String::clone_utf8(package.main());
            // SAFETY: the strings outlive the call.
            unsafe {
                crate::cpp::Bun__warnAboutInvalidMain(
                    global,
                    &raw const package_json_path,
                    &raw const main,
                )
            }?;
        }
        Ok(Ok(path))
    }

    pub fn print_exception(
        &self,
        exception: &Exception,
        exception_list: Option<&mut ExceptionList>,
        writer: &mut dyn bun_io::Write,
        allow_side_effects: bool,
    ) {
        let mut formatter = crate::console_object::Formatter::new(self.global());
        let colors = bun_core::Output::enable_ansi_colors_stderr();
        self.print_errorlike_object(
            exception.value(),
            Some(exception),
            exception_list,
            &mut formatter,
            writer,
            colors,
            allow_side_effects,
        );
        // `defer formatter.deinit()` → Drop.
    }

    /// Deletes the synthetic main-entry module from the module registry.
    pub fn clear_entry_point(&self) -> JsResult<()> {
        if self.main().is_none() {
            return Ok(());
        }
        let str = bun_core::EncodedSlice::latin1(MAIN_FILE_NAME);
        self.global().delete_module_registry_entry(&str)
    }

    /// Whether the per-test-isolation source provider cache is active.
    #[unsafe(export_name = "Bun__VM__useIsolationSourceProviderCache")]
    pub extern "C" fn use_isolation_source_provider_cache(&self) -> bool {
        self.test_isolation_enabled.get()
            && !bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_DISABLE_ISOLATION_SOURCE_CACHE::get()
                .unwrap_or(false)
    }

    #[unsafe(export_name = "Bun__VM__isInPreload")]
    pub extern "C" fn is_preloading(&self) -> bool {
        self.is_in_preload.get()
    }

    #[unsafe(export_name = "Bun__VM__isMainModule")]
    pub extern "C" fn is_main_module(&self, key: &bun_core::String) -> bool {
        self.main().is_some_and(|main| key.eql_utf8(main))
    }

    #[unsafe(export_name = "Bun__VM__didResolveEntryPoint")]
    pub extern "C" fn did_resolve_entry_point(&self, key: &bun_core::String) {
        let key = key.to_utf8();
        if bun_paths::is_absolute(&key) && !bun_core::strings::contains_char(&key, b'?') {
            (self.main_resolved_path).set(bun_core::String::clone_utf8(&key));
        }
    }

    /// Whether `bun test` transpiles `key` as an entry point when it's loaded now.
    #[unsafe(export_name = "Bun__VM__isTestEntryPoint")]
    pub extern "C" fn is_test_entry_point(&self, key: &bun_core::String) -> bool {
        self.is_main_module(key) || self.is_preload(key)
    }

    #[unsafe(export_name = "Bun__VM__isPreload")]
    pub extern "C" fn is_preload(&self, key: &bun_core::String) -> bool {
        self.is_in_preload.get()
            && self.preload_hash.get() == bun_watcher::Watcher::get_hash(&key.to_utf8())
    }

    #[unsafe(export_name = "Bun__VM__isRunningVitestEntry")]
    pub extern "C" fn is_running_vitest_entry(&self) -> bool {
        self.is_running_vitest_entry.get()
    }

    #[unsafe(export_name = "Bun__VM__hasGlobalsOfVitest")]
    pub extern "C" fn has_globals_of_vitest(&self) -> bool {
        let options = &self.transpiler.get().options;
        options.vitest_globals || options.test_file_imports_vitest
    }

    /// Resets entry-point state and re-loads `entry_path` for the test runner, returning the load promise.
    pub(crate) fn reload_entry_point_for_test_runner(
        &self,
        entry_path: &[u8],
    ) -> crate::CrateResult<&JSInternalPromise> {
        let entry_path = crate::compiled_program::entry_module_key(entry_path);
        self.has_loaded.set(
            crate::compiled_program::runs_in_place()
                && crate::compiled_program::is_compiled_module(entry_path),
        );
        self.set_main(Some(entry_path));
        self.main_resolved_path.set(bun_core::String::EMPTY);
        self.overridden_main.set(Default::default());
        if self.test_isolation_state.shares_global.get() {
            Bun__Process__resetArgv(self.global());
        }

        self.event_loop().ensure_waker();

        bun_sys::permission::finish_startup();
        let _ = self.ensure_debugger(true);
        if bun_sys::permission::is_enabled() {
            crate::cpp::Bun__preExecutionBootstrap(self.global());
        }

        if bun_resolve_builtins::Gate::Vfs.is_open()
            && crate::compiled_program::can_load_unused_library_modules()
        {
            crate::cpp::Bun__preExecutionBootstrap(self.global());
        }

        if !self.transpiler.get().options.disable_transpilation {
            if let Some(hooks) = runtime_hooks() {
                return (hooks.load_preloads)(self, AfterPreloads::TestFile);
            }
        }
        self.load_test_file()
    }

    fn load_test_file(&self) -> crate::CrateResult<&JSInternalPromise> {
        // After the preloads, so the modules they loaded still count as loaded by a preload.
        crate::cpp::JSMock__didBeginTestFile(self.global());

        let global = self.global();
        let main = (self.main()).expect("set to the test file above");
        let main_str = bun_core::StringView::from_bytes(main);
        let promise =
            match jsc::JSModuleLoader::resolve_and_load_and_evaluate_module(global, &main_str) {
                Some(promise) => promise,
                // Not resolving is this file's failure, like not loading.
                None => {
                    let rejected = crate::JSPromise::rejected_promise_with_caught_exception(
                        self.global(),
                        jsc::JsError::Thrown,
                    )?;
                    // Like the loader's: whoever loads the file reports it, not the rejection tracker.
                    rejected.set_handled();
                    rejected
                }
            };
        self.set_pending_internal_promise(Some(promise));
        Ok(promise)
    }

    /// Load a worker's entry: fetch and link its module graph and begin
    /// evaluating it. Returns once evaluation has begun (or the load failed) —
    /// the promise may still be pending on a top-level await, which then
    /// continues in the worker's normal event loop, as in Node.
    pub(crate) fn load_entry_point_for_web_worker(
        &self,
        entry_path: &[u8],
    ) -> crate::CrateResult<&JSInternalPromise> {
        let promise = self.reload_entry_point(Some(entry_path))?;
        self.event_loop()
            .wait_for_worker_entry_evaluation(jsc::AnyPromise(promise));
        if let Some(worker) = self.worker_ref() {
            if worker.has_requested_terminate() {
                return Err(crate::CrateError::WorkerTerminated);
            }
        }
        Ok(promise)
    }

    /// Waits for `pending_internal_promise` to settle. If it never can, replaces it with a rejected promise and returns that.
    pub fn wait_for_test_runner_load(&self, file: &[u8]) -> Option<&JSInternalPromise> {
        // pending_internal_promise can change if hot module reloading is enabled
        let waited = self.event_loop().wait_at_top_level(|| {
            self.pending_internal_promise()
                .is_none_or(|promise| promise.status() != crate::js_promise::Status::Pending)
        });
        let Err(nothing_left @ crate::event_loop::TopLevelWaitError::NothingLeft) = waited else {
            return None;
        };
        let global = self.global();
        let module = if self.is_in_preload.get() {
            self.end_preloads();
            "A preload".to_string()
        } else {
            bun_core::fmt::quote(file).to_string()
        };
        let notes = crate::cpp::Bun__evictUnfinishedModules(global);
        let rejected = crate::JSPromise::rejected_promise(
            global,
            global.create_error_instance(format_args!(
                "{module} never finished loading\nnote: {nothing_left}{notes}"
            )),
        );
        // The caller reports it, so keep it away from the unhandled-rejection tracker.
        rejected.set_handled();
        self.set_pending_internal_promise(Some(rejected));
        Some(rejected)
    }

    /// Loads a test-file entry point and waits for the load promise to settle.
    pub fn load_entry_point_for_test_runner(
        &self,
        entry_path: &[u8],
    ) -> crate::CrateResult<&JSInternalPromise> {
        let promise = self.reload_entry_point_for_test_runner(entry_path)?;

        if !self.is_watcher_enabled() && promise.status() == crate::js_promise::Status::Rejected {
            return Ok(promise);
        }
        if let Some(rejected) = self.wait_for_test_runner_load(entry_path) {
            return Ok(rejected);
        }

        // Pre-arm the waker so this settled-promise tick cannot park (#36450).
        self.wakeup();
        self.auto_tick();
        Ok(self.pending_internal_promise().unwrap())
    }

    /// Tracks a listening socket so watch-mode reloads can close it.
    pub fn add_listening_socket_for_watch_mode(&self, socket: bun_sys::Fd) {
        if self.hot_reload.get() != HotReload::Watch && !self.test_isolation_enabled.get() {
            return;
        }
        self.rare_data().add_listening_socket_for_watch_mode(socket);
    }

    /// Stops tracking a watch-mode listening socket.
    pub fn remove_listening_socket_for_watch_mode(&self, socket: bun_sys::Fd) {
        if self.hot_reload.get() != HotReload::Watch && !self.test_isolation_enabled.get() {
            return;
        }
        self.rare_data()
            .remove_listening_socket_for_watch_mode(socket);
    }

    pub fn set_process_cwd(&self, to: &bun_core::ZStr) -> bun_sys::Result<()> {
        let fs = self.fs();
        bun_sys::chdir(to)?;
        bun_core::did_change_working_directory();
        let mut buf = bun_paths::path_buffer_pool::get();
        let mut cwd = match bun_sys::getcwd_z(&mut buf) {
            bun_sys::Result::Ok(cwd) => bun_paths::Path::from(cwd),
            bun_sys::Result::Err(err) => {
                let _ = bun_sys::chdir(&bun_paths::Path::from(fs.top_level_dir()));
                bun_core::did_change_working_directory();
                return bun_sys::Result::Err(err);
            }
        };
        #[cfg(windows)]
        bun_sys::save_working_directory_of_drive();
        cwd.push_trailing_sep();
        fs.set_top_level_dir(Self::intern_cwd(fs, &cwd));
        Ok(())
    }

    /// Returns a `'static` copy of `cwd`. Other threads keep slices of the cwd, so a published one
    /// is never overwritten or freed.
    fn intern_cwd(fs: &bun_resolver::fs::FileSystem, cwd: &[u8]) -> &'static [u8] {
        static CACHE: bun_core::Mutex<Option<bun_collections::HashMap<&'static [u8], ()>>> =
            bun_core::Mutex::new(None);
        let mut cache = CACHE.lock();
        let cache = cache.get_or_insert_default();
        if let Some((&interned, ())) = cache.get_key_value(cwd) {
            return interned;
        }
        let interned = bun_core::handle_oom(fs.dirname_store().append(cwd));
        cache.insert(interned, ());
        interned
    }

    /// Whether `group` outlives a test file under `--isolate`: the spawn-IPC pool (this process's
    /// own inbound IPC included) and the test-parallel channel.
    fn is_test_runner_socket_group(&self, group: *const uws::SocketGroup) -> bool {
        self.rare_data.get().is_some_and(|rare| {
            core::ptr::eq(group, &raw const rare.spawn_ipc_group)
                || core::ptr::eq(group, &raw const rare.test_parallel_ipc_group)
        })
    }

    /// One sweep over the sockets a test file opened. What a close handler opens meanwhile stays open.
    fn close_test_file_sockets(&self) {
        let data = &uws::Loop::get().internal_loop_data;
        // The next group is parked in the loop's iterator, which unlinking a group advances past
        // it: a close handler may unlink any group, and its owner then free it. One it links goes
        // to the head, behind the walk.
        data.iterator.set(data.head());
        while let Some(group) = NonNull::new(data.iterator.get()) {
            let group = group.as_ptr();
            // SAFETY: `group` is a live `us_socket_group_t` linked in the loop. The caller's
            // `stop_context_handles` stops whoever listens in it.
            unsafe {
                data.iterator.set((*group).next());
                if !self.is_test_runner_socket_group(group) {
                    uws::socket_group::us_socket_group_close_all(group);
                }
            }
        }
    }

    /// A group is linked into the loop while it has a socket.
    fn has_test_file_sockets(&self) -> bool {
        let mut maybe_group = uws::Loop::get().internal_loop_data.head();
        while let Some(group) = NonNull::new(maybe_group) {
            if !self.is_test_runner_socket_group(group.as_ptr()) {
                return true;
            }
            // SAFETY: `group` is a live `us_socket_group_t` linked in the loop.
            maybe_group = unsafe { (*group.as_ptr()).next() };
        }
        false
    }

    /// `release` runs in the next [`swap_global_for_test_isolation`](Self::swap_global_for_test_isolation),
    /// once the outgoing realm is retired: its close handlers and last microtasks have run, and
    /// none of its script runs again.
    pub fn release_at_retirement(&self, release: Box<dyn FnOnce()>) {
        let at_retirement = &self.test_isolation_state.at_retirement;
        at_retirement.with_mut(|it| it.push(release));
    }

    /// Replaces the global object between test files so each file runs in a fresh realm.
    ///
    /// Callers must run `bun_runtime::jsc_hooks::stop_active_handles_for_test_isolation(vm)`
    /// first so leaked watchers/servers are stopped while their close handlers
    /// can still run (dropping their JS-side Strongs, which otherwise pin the
    /// outgoing global) before the blind socket-group close below.
    pub fn swap_global_for_test_isolation(&self) {
        debug_assert!(self.test_isolation_enabled.get());
        // Only the file's graph and its context are torn down. The global object is kept.
        let shares_global = self.test_isolation_state.shares_global.get();

        // The finished file's workers, ports, channels and sockets are stopped
        // first (no events dispatched), before its socket groups and timers are
        // swept and before the new global exists.
        if !shares_global {
            Zig__GlobalObject__stopActiveDOMObjectsForTestIsolation(self.global());
        }

        if let Some(cwd) = self.test_isolation_state.saved_cwd.take() {
            let _ = self.set_process_cwd(&bun_paths::Path::from(&cwd));
        }

        let _ = self.event_loop().drain_microtasks();

        // The finished file's close handlers run, and may dial again.
        self.close_test_file_sockets();
        if let Some(rare) = self.rare_data.get() {
            rare.listening_sockets_for_watch_mode.lock().clear();
            // `setCallbacks` is once-only (node/src/quic/bindingdata.cc
            // `BindingData::SetCallbacks`), so a holder left by the outgoing
            // global makes the next file's call a no-op and dispatches
            // node:quic events into the dead realm.
            if !shares_global {
                rare.node_quic_callbacks.set(Default::default());
                // The next file's `node:tls` starts from the stock defaults, so native clients must too.
                let had_ca = rare.tls_default_ca.take().is_some();
                let had_ciphers = rare.tls_default_ciphers.take().is_some();
                if had_ca || had_ciphers {
                    rare.drop_client_tls_defaults();
                }
            }
        }
        let _ = self.event_loop().drain_microtasks();

        let _ = self.auto_killer.kill();
        self.auto_killer.clear();

        // The outgoing file's exit: work it left in flight (thread-pool jobs,
        // the children just killed) lands later and must not resume its script.
        if shares_global {
            Zig__GlobalObject__retireDerivedRealmsForTestIsolation(self.global());
            Bun__TestFile__leaveModuleGraph(self.global());
            self.test_isolation_state
                .file_context
                .set(crate::ContextId::NONE);
        } else {
            Zig__GlobalObject__retireForTestIsolation(self.global());
        }
        // What the outgoing file's close handlers and last microtasks opened
        // since the caller's sweep.
        let _ = self.stop_context_handles(crate::StopReason::Disposed);
        for release in self.test_isolation_state.at_retirement.take() {
            release();
        }
        // Nothing enters its script now, so no close handler dials again: this sweep leaves no socket.
        self.close_test_file_sockets();
        debug_assert!(!self.has_test_file_sockets());
        self.test_isolation_generation.update(|n| n.wrapping_add(1));

        // The outgoing file's JS timers would otherwise release their pins only
        // when they fire — a module-scope `setTimeout(cb, 3_600_000)` keeps a
        // Strong on its wrapper (and thereby the outgoing global's whole
        // graph) for an hour. Every TimeoutObject / ImmediateObject /
        // AbortSignal timeout in the heap belongs to the outgoing file (the
        // new global doesn't exist yet), so drop them eagerly, same as
        // `global_exit()`. Runs no user JS.
        //
        // The hook also runs `StatWatcherScheduler::shutdown_for_exit` first:
        // it drains the (already-closed — the caller ran
        // `stop_active_handles_for_test_isolation` before this swap) watcher queue and retires
        // the per-VM scheduler singleton, which the next file's first
        // `fs.watchFile` lazily recreates. That per-file reset is intentional
        // — the scheduler's queue and in-flight work-pool task belong to the
        // outgoing file, and its brief spin-wait is bounded by at most one
        // in-flight `stat()`.
        if let Some(hooks) = runtime_hooks() {
            (hooks.cancel_timers)(self, None);
        }

        self.overridden_main.set(Default::default());
        self.entry_point_result.value.set(Default::default());
        self.entry_point_result.cjs_set_value.set(false);
        self.entry_point_result.evaluated_as_cjs.set(false);
        self.entry_point_result.throw_was_handled.set(None);
        self.set_pending_internal_promise(None);
        self.has_patched_run_main.set(false);
        self.has_module_hooks.set(false);
        self.set_main(None);
        self.main_resolved_path.set(bun_core::String::EMPTY);
        self.unhandled_error_counter.set(0);

        if shares_global {
            self.undo_process_env_side_effects();
            self.undo_synthetic_allocation_limit();
            self.undo_source_maps_support();
            return;
        }

        // Loaded macros are functions of the outgoing realm, so the next file loads its own.
        self.macros.with_mut(MacroMap::clear_retaining_capacity);
        self.module_loader.macro_load_states.clear();

        let old_global = self.global.get();
        let new_global = JSGlobalObject::create_for_test_isolation(self.global());
        self.global.0.set(new_global);
        VMHolder::set_cached_global_object(Some(new_global));
        self.regular_event_loop.copy_global_from(self);
        self.macro_event_loop.copy_global_from(self);
        if let Some(rare) = self.rare_data.get() {
            rare.cleanup_hooks.with_mut(|hooks| {
                for hook in hooks {
                    if hook.global_this == old_global {
                        hook.global_this = new_global;
                    }
                }
            });
        }

        self.undo_process_env_side_effects();
        self.undo_synthetic_allocation_limit();
        self.undo_source_maps_support();
    }

    /// The switch is on the VM, which outlives the file: put the startup value back so a file's setting stays with it.
    fn undo_source_maps_support(&self) {
        self.source_mappings
            .set_source_maps_support(SourceMapsSupport::all(
                (self.transpiler.get().options.transform_options).enable_source_maps,
            ));
    }

    /// `--isolate=modules`: creates the graph for the test file that's about to run.
    pub fn enter_module_graph_for_test_isolation(&self) -> JsResult<()> {
        let state = &self.test_isolation_state;
        if state.shares_global.get() && state.file_context.get() == crate::ContextId::NONE {
            // The first call snapshots the globals. Later calls restore them.
            let global = self.global();
            let restore_globals = crate::cpp::Bun__TestGlobals__getRestoreFunction(global)?;
            restore_globals.call(global, JSValue::UNDEFINED, &[])?;
            let id = Bun__TestFile__enterModuleGraph(global);
            state.file_context.set(crate::ContextId::from_raw(id));
        }
        Ok(())
    }

    /// `setSyntheticAllocationLimitForTesting` lowers a process-wide limit.
    /// Put the startup value back so a file's limit stays with that file.
    fn undo_synthetic_allocation_limit(&self) {
        if let Some(limit) = self.test_isolation_state.synthetic_allocation_limit.get() {
            SYNTHETIC_ALLOCATION_LIMIT.store(limit, core::sync::atomic::Ordering::Relaxed);
            STRING_ALLOCATION_LIMIT.store(limit, core::sync::atomic::Ordering::Relaxed);
        }
    }

    /// The `process.env` keys with a custom setter (`applySharedEnvSideEffects`
    /// in JSEnvironmentVariableMap.cpp) write past the env object: TZ into the
    /// WTF time zone override, NODE_TLS_REJECT_UNAUTHORIZED and
    /// BUN_CONFIG_VERBOSE_FETCH into per-VM caches, and the proxy keys into the
    /// env map that seeds the next global's `process.env`. Put each back to
    /// its startup state so a file's write does not reach the files after it.
    fn undo_process_env_side_effects(&self) {
        self.default_tls_reject_unauthorized.set(None);
        self.default_verbose_fetch.set(None);
        self.restore_test_time_zone();
        if let Some(snapshot) = self.test_isolation_state.proxy_env.get() {
            let mut slots = self.proxy_env_storage.lock();
            slots.restore(&mut self.transpiler.get().env_mut().map, snapshot);
        }
    }

    /// Goes back to the time zone `bun test` started with. `delete process.env.TZ` in a test does this too.
    #[unsafe(export_name = "Bun__VM__restoreTestTimeZone")]
    pub extern "C" fn restore_test_time_zone(&self) {
        if let Some(tz) = self.test_isolation_state.time_zone.get() {
            let global = self.global();
            // A name ICU rejects, like ":/etc/localtime", means the system's zone.
            if !global.set_time_zone(&bun_core::EncodedSlice::from_bytes(tz)) {
                let _ = global.set_time_zone(&bun_core::EncodedSlice::from_bytes(b""));
            }
        }
    }

    /// Loads and evaluates a macro entry module, waiting for its promise.
    #[inline]
    pub(crate) fn _load_macro_entry_point(&self, entry_path: &[u8]) -> Option<&JSInternalPromise> {
        let path_str = bun_core::StringView::from_bytes(entry_path);
        let promise = jsc::JSModuleLoader::load_and_evaluate_module(self.global(), &path_str)?;
        let _ = self.wait_for_promise(jsc::AnyPromise(promise));
        Some(promise)
    }

    /// Prints an error-like JS value to the console via the error handler.
    pub fn print_error_like_object_to_console(&self, value: JSValue) {
        self.run_error_handler(value, None);
    }

    pub fn print_errorlike_object(
        &self,
        value: JSValue,
        exception: Option<&Exception>,
        mut exception_list: Option<&mut ExceptionList>,
        formatter: &mut crate::console_object::Formatter,
        writer: &mut dyn bun_io::Write,
        allow_ansi_color: bool,
        allow_side_effects: bool,
    ) {
        // Note: the post-print stack/exception_list block is handled at the
        // tail instead of via a drop guard (the body has no early-`?` returns
        // once the AggregateError branch is taken).
        let global_ref = self.global();

        let errors = if value.is_aggregate_error(global_ref) {
            match value.fast_get(global_ref, jsc::BuiltinName::errors) {
                Ok(errors) => errors,
                Err(_) => {
                    global_ref.clear_exception();
                    None
                }
            }
        } else {
            None
        };
        if let Some(errors) = errors {
            let members_past_cap =
                formatter.depth.saturating_add(1) > formatter.error_chain_max_depth();
            if members_past_cap {
                self.print_error_from_maybe_private_data(
                    value,
                    exception_list.as_deref_mut(),
                    formatter,
                    writer,
                    allow_ansi_color,
                    allow_side_effects,
                );
            }
            // Note: `JSValue::for_each` takes a C-ABI fn
            // pointer + ctx, so thread the captures through a struct.
            struct AggCtx<'c, 'a> {
                formatter: &'c mut crate::console_object::Formatter<'a>,
                writer: &'c mut dyn bun_io::Write,
                exception_list: Option<&'c mut ExceptionList>,
                allow_ansi_color: bool,
                allow_side_effects: bool,
                printed_member: bool,
            }
            extern "C" fn agg_iter(
                _vm: *mut crate::VM,
                _global: &JSGlobalObject,
                ctx: &mut AggCtx<'_, '_>,
                next_value: JSValue,
            ) {
                let vm = VirtualMachine::get();
                let depth = ctx.formatter.depth.saturating_add(1);
                let mut deeper = SetForScope::new(&mut *ctx.formatter, |f| &mut f.depth, depth);
                let formatter = &mut *deeper;
                let writer = &mut *ctx.writer;
                ctx.printed_member = true;
                if next_value.is_cell()
                    && next_value.js_type() == crate::JSType::ErrorInstance
                    && formatter.visited_contains(next_value)
                {
                    let _ = if ctx.allow_ansi_color {
                        writer.write_all(
                            bun_core::pretty_fmt!("<r><cyan>[Circular]<r>\n", true).as_bytes(),
                        )
                    } else {
                        writer.write_all(
                            bun_core::pretty_fmt!("<r><cyan>[Circular]<r>\n", false).as_bytes(),
                        )
                    };
                } else if formatter.depth > formatter.error_chain_max_depth()
                    || !formatter.stack_check.is_safe_to_recurse()
                {
                    let _ = if ctx.allow_ansi_color {
                        writer.write_all(
                            bun_core::pretty_fmt!("<r><cyan>[Error ...]<r>\n", true).as_bytes(),
                        )
                    } else {
                        writer.write_all(
                            bun_core::pretty_fmt!("<r><cyan>[Error ...]<r>\n", false).as_bytes(),
                        )
                    };
                } else {
                    vm.print_errorlike_object(
                        next_value,
                        None,
                        ctx.exception_list.as_deref_mut(),
                        formatter,
                        writer,
                        ctx.allow_ansi_color,
                        ctx.allow_side_effects,
                    );
                }
            }
            let mut ctx = AggCtx {
                formatter: &mut *formatter,
                writer: &mut *writer,
                exception_list: exception_list.as_deref_mut(),
                allow_ansi_color,
                allow_side_effects,
                printed_member: false,
            };
            if errors.for_each(global_ref, &mut ctx, agg_iter).is_err() {
                global_ref.clear_exception();
            }
            if ctx.printed_member || members_past_cap {
                return;
            }
            // `errors` is empty or not iterable: print the AggregateError itself.
        }

        let was_internal = self.print_error_from_maybe_private_data(
            value,
            exception_list.as_deref_mut(),
            formatter,
            writer,
            allow_ansi_color,
            allow_side_effects,
        );

        if was_internal {
            if let Some(exception_) = exception {
                let mut holder = crate::zig_exception::Holder::init();
                let zig_exception: &mut ZigException<'_> = holder.zig_exception();
                exception_.get_stack_trace(global_ref, &mut zig_exception.stack);
                if zig_exception.stack.frames_len > 0 {
                    let _ = Self::print_stack_trace(writer, &zig_exception.stack, allow_ansi_color);
                }
                if let Some(list) = exception_list {
                    let origin = self.is_from_devserver.then_some(&self.origin);
                    zig_exception.add_to_error_list(list, self.top_level_dir(), origin);
                }
            }
        }
    }

    fn print_error_from_maybe_private_data(
        &self,
        value: JSValue,
        exception_list: Option<&mut ExceptionList>,
        formatter: &mut crate::console_object::Formatter,
        writer: &mut dyn bun_io::Write,
        allow_ansi_color: bool,
        allow_side_effects: bool,
    ) -> bool {
        macro_rules! write_msg {
            ($msg:expr, $w:expr, $color:expr) => {
                if $color {
                    let _ = $msg.write_format::<true>(&mut bun_io::AsFmt::new($w));
                } else {
                    let _ = $msg.write_format::<false>(&mut bun_io::AsFmt::new($w));
                }
            };
        }

        if value.js_type() == jsc::JSType::DOMWrapper {
            if let Some(build_error) = value.as_class_ref::<crate::BuildMessage>() {
                if !build_error.logged.get() {
                    if self.had_errors.get() {
                        let _ = writer.write_all(b"\n");
                    }
                    write_msg!(build_error.msg, writer, allow_ansi_color);
                    build_error.logged.set(true);
                    let _ = writer.write_all(b"\n");
                }
                self.had_errors
                    .set(self.had_errors.get() || build_error.msg.kind == bun_ast::Kind::Err);
                if exception_list.is_some() {
                    // `log_mut()` is the centralized set-once `Option<NonNull>`
                    // accessor — single audited deref lives there.
                    if let Some(log) = self.log_mut() {
                        let _ = log.add_msg(build_error.msg.clone());
                    }
                }
                bun_core::Output::flush();
                return true;
            } else if let Some(resolve_error) = value.as_class_ref::<crate::ResolveMessage>() {
                if !resolve_error.logged.get() {
                    if self.had_errors.get() {
                        let _ = writer.write_all(b"\n");
                    }
                    write_msg!(resolve_error.msg_to_print(), writer, allow_ansi_color);
                    resolve_error.logged.set(true);
                    let _ = writer.write_all(b"\n");
                }
                self.had_errors
                    .set(self.had_errors.get() || resolve_error.msg.kind == bun_ast::Kind::Err);
                if exception_list.is_some() {
                    // `log_mut()` is the centralized set-once `Option<NonNull>`
                    // accessor — single audited deref lives there.
                    if let Some(log) = self.log_mut() {
                        let _ = log.add_msg(resolve_error.msg.clone());
                    }
                }
                bun_core::Output::flush();
                return true;
            }
        }

        if let Err(err) = self.print_error_instance_js(
            value,
            exception_list,
            formatter,
            writer,
            allow_ansi_color,
            allow_side_effects,
        ) {
            if err == crate::CrateError::JSError {
                self.global().clear_exception();
            } else {
                #[cfg(debug_assertions)]
                {
                    bun_core::pretty_errorln!(
                        "Error while printing Error-like object: {}",
                        err.name()
                    );
                    bun_core::Output::flush();
                }
            }
        }
        false
    }

    pub(crate) fn print_stack_trace(
        writer: &mut dyn bun_io::Write,
        trace: &crate::ZigStackTrace<'_>,
        allow_ansi_colors: bool,
    ) -> crate::CrateResult<()> {
        use crate::zig_stack_frame::LineColumn;
        let stack = trace.frames();
        if stack.is_empty() {
            return Ok(());
        }
        let vm = VirtualMachine::get();
        let origin = if vm.is_from_devserver {
            Some(&vm.origin)
        } else {
            None
        };
        let dir = vm.top_level_dir();

        for frame in stack {
            let file_slice = frame.source_url.to_utf8();
            let func_slice = frame.function_name.to_utf8();
            let file = file_slice.slice();
            let func = func_slice.slice();
            if file.is_empty() && func.is_empty() {
                continue;
            }
            // Format into a scratch `String` to probe whether the formatter
            // emits anything.
            let has_name = {
                use core::fmt::Write as _;
                let mut probe = String::new();
                let _ = write!(probe, "{}", frame.name_formatter(false));
                !probe.is_empty()
            };

            // Route through `bun_core::pretty_fmt!` with a local wrapper that
            // dispatches on the runtime `allow_ansi_colors` flag.
            macro_rules! pretty_write {
                ($fmt:literal $(, $arg:expr)* $(,)?) => {
                    if allow_ansi_colors {
                        write!(writer, bun_core::pretty_fmt!($fmt, true) $(, $arg)*)
                    } else {
                        write!(writer, bun_core::pretty_fmt!($fmt, false) $(, $arg)*)
                    }
                };
            }
            if has_name && !frame.position.is_invalid() {
                pretty_write!(
                    "<r>      <d>at <r>{}<d> (<r>{}<d>)<r>\n",
                    frame.name_formatter(allow_ansi_colors),
                    frame.source_url_formatter(dir, origin, LineColumn::Include, allow_ansi_colors)
                )?;
            } else if !frame.position.is_invalid() {
                pretty_write!(
                    "<r>      <d>at <r>{}\n",
                    frame.source_url_formatter(dir, origin, LineColumn::Include, allow_ansi_colors)
                )?;
            } else if has_name {
                pretty_write!(
                    "<r>      <d>at <r>{}<d>\n",
                    frame.name_formatter(allow_ansi_colors)
                )?;
            } else {
                pretty_write!(
                    "<r>      <d>at <r>{}<d>\n",
                    frame.source_url_formatter(dir, origin, LineColumn::Include, allow_ansi_colors)
                )?;
            }
        }
        Ok(())
    }

    pub fn remap_stack_frame_positions(
        &self,
        frames: &mut [crate::ZigStackFrame<'_>],
        space: PositionSpace,
    ) {
        if frames.is_empty() {
            return;
        }
        // **Warning** this method can be called in the heap collector thread!!
        let _guard = self.remap_stack_frames_mutex.lock_guard();

        // Note: a last-`(hash → InternalSourceMap)` cache across the loop
        // would be purely a perf optimization (most stacks repeat the same
        // source); do the straightforward per-frame resolve. See the PERF
        // note below.
        for frame in frames {
            if frame.position.is_invalid() || frame.remapped {
                continue;
            }
            if frame.source_url.is_empty() {
                frame.remapped = true;
                continue;
            }
            // PERF: could cache `(hash → ism)` across iterations.
            let resolved = {
                let source_url = frame.source_url.to_utf8();
                self.resolve_source_mapping(
                    source_url.slice(),
                    frame.position.line,
                    frame.position.column,
                    bun_sourcemap::SourceContentHandling::NoSourceContents,
                    space,
                )
                .map(|lookup| {
                    (
                        lookup.display_source_url_if_needed(source_url.slice()),
                        lookup,
                    )
                })
            };
            if let Some((display_url, lookup)) = resolved {
                if let Some(source_url) = display_url {
                    frame.source_url = source_url.into();
                }
                // Direct copy; both sides are
                // `bun_core::Ordinal`. A `from_zero_based` round-trip would
                // debug-assert on the valid INVALID (-1) sentinel.
                frame.position.line = lookup.mapping.original.lines;
                frame.position.column = lookup.mapping.original.columns;
                if let Some(map) = &lookup.source_map
                    && map.has_resolved_source_names
                {
                    frame.by_own_source_map = true;
                    if let Some(name) = map.mappings.get_name(lookup.mapping.name_index) {
                        frame.function_name = bun_core::String::clone_utf8(name).into();
                    }
                }
                frame.remapped = true;
            } else {
                frame.remapped = true;
            }
        }
    }

    /// Fills `exception` from `error_instance`, remapping stack frames through source maps.
    /// `source_code` receives the text that `exception`'s source lines borrow.
    #[must_use = "hold the guard until `exception` is printed"]
    pub(crate) fn remap_zig_exception<'a>(
        &self,
        exception: &mut ZigException<'a>,
        error_instance: JSValue,
        exception_list: Option<&mut ExceptionList>,
        source_code: &'a mut bun_core::Utf8Bytes<'static>,
        allow_source_code_preview: bool,
    ) -> Option<ModuleLoader::ArenaResetGuard<'_>> {
        error_instance.to_zig_exception(self.global(), exception);
        let mut enable_source_code_preview = allow_source_code_preview
            && !(bun_core::env_var::feature_flag::BUN_DISABLE_SOURCE_CODE_PREVIEW::get()
                .unwrap_or(false)
                || bun_core::env_var::feature_flag::BUN_DISABLE_TRANSPILED_SOURCE_CODE_PREVIEW::get()
                    .unwrap_or(false));

        let arena_reset = self.remap_zig_exception_frames(
            exception,
            error_instance,
            source_code,
            &mut enable_source_code_preview,
        );

        #[cfg(debug_assertions)]
        {
            // SAFETY: `source_lines_numbers[0]` is always valid —
            // `Holder` backs it with a `[i32; SOURCE_LINES_COUNT]`.
            if !enable_source_code_preview && unsafe { *exception.stack.source_lines_numbers } != -1
            {
                bun_core::Output::panic(format_args!(
                    "Do not collect source code when we don't need to"
                ));
            }
        }
        if let Some(list) = exception_list {
            let origin = self.is_from_devserver.then_some(&self.origin);
            exception.add_to_error_list(list, self.top_level_dir(), origin);
        }
        arena_reset
    }

    /// [`Self::remap_zig_exception`]'s work on the frames and source lines. A REPL frame clears `enable_source_code_preview`.
    fn remap_zig_exception_frames<'a>(
        &self,
        exception: &mut ZigException<'a>,
        error_instance: JSValue,
        source_code: &'a mut bun_core::Utf8Bytes<'static>,
        enable_source_code_preview: &mut bool,
    ) -> Option<ModuleLoader::ArenaResetGuard<'_>> {
        let global = self.global();

        fn is_noisy_builtin(name: &bun_core::String) -> bool {
            name.eq_ascii(b"asyncModuleEvaluation")
                || name.eq_ascii(b"link")
                || name.eq_ascii(b"linkAndEvaluateModule")
                || name.eq_ascii(b"moduleEvaluation")
                || name.eq_ascii(b"processTicksAndRejections")
        }
        fn is_hidden_frame(f: &crate::ZigStackFrame<'_>) -> bool {
            f.source_url.eq_ascii(b"bun:wrap") || f.function_name.eq_ascii(b"::bunternal::")
        }
        fn is_unknown_source(url: &bun_core::String) -> bool {
            url.is_empty() || url.eq_ascii(b"[unknown]") || url.starts_with_ascii(b"[source:")
        }

        let mut frames_len = exception.stack.frames_len as usize;
        // SAFETY: `frames_ptr[..frames_len]` is the caller-owned `Holder`
        // backing buffer (ZigStackTrace contract).
        let frames_buf =
            unsafe { bun_core::ffi::slice_mut(exception.stack.frames_ptr, frames_len) };

        if self.hide_bun_stackframes.get() {
            let mut start_index: Option<usize> = None;
            for (i, frame) in frames_buf.iter().enumerate() {
                if is_hidden_frame(frame) {
                    start_index = Some(i);
                    break;
                }
                // Workaround for being unable to hide that specific frame
                // without also hiding the frame before it.
                if is_unknown_source(&frame.source_url) && is_noisy_builtin(&frame.function_name) {
                    start_index = Some(0);
                    break;
                }
            }
            if let Some(k) = start_index {
                let mut j = k;
                for i in k..frames_len {
                    let frame = &frames_buf[i];
                    if is_hidden_frame(frame) {
                        continue;
                    }
                    if is_unknown_source(&frame.source_url)
                        && is_noisy_builtin(&frame.function_name)
                    {
                        continue;
                    }
                    // Swap rather than overwrite: the discarded tail past `j`
                    // still owns its strings and is released with the Holder.
                    frames_buf.swap(j, i);
                    j += 1;
                }
                exception.stack.frames_len = j as u8;
                frames_len = j;
            }
        }

        let frames = &mut frames_buf[..frames_len];
        if frames.is_empty() {
            return None;
        }

        // Pick the top-most non-builtin frame for source preview.
        let mut top: usize = 0;
        let mut top_frame_is_builtin = false;
        if self.hide_bun_stackframes.get() {
            for (i, frame) in frames.iter().enumerate() {
                if frame.is_in_builtin_module()
                    || frame.source_url.is_empty()
                    || frame.source_url.eq_ascii(b"native")
                    || frame.source_url.eq_ascii(b"unknown")
                    || frame.source_url.eq_ascii(b"[unknown]")
                    || frame.source_url.starts_with_ascii(b"[source:")
                {
                    top_frame_is_builtin = true;
                    continue;
                }
                top = i;
                top_frame_is_builtin = false;
                break;
            }
        }

        // Don't show source code preview for REPL frames — it would show the
        // transformed IIFE wrapper code, not what the user typed.
        if frames[top].source_url.eq_ascii(b"[repl]") {
            *enable_source_code_preview = false;
        }

        // `collect_source_lines` takes those of the first frame.
        let shows_first_frame = *enable_source_code_preview
            && !(self.hide_bun_stackframes.get() && frames[0].is_in_builtin_module());

        let already_remapped = frames[top].remapped;
        // The frame no longer says which module it is from. With source maps on, its name can be a source of a module's own source map.
        let shown_source = if already_remapped && self.source_mappings.source_maps_support().enabled
        {
            self.source_mappings
                .shown_source(frames[top].source_url.to_utf8().slice())
        } else {
            ShownSource::Unclaimed
        };
        // It is not known whose text an ambiguous name stands for.
        let has_ambiguous_source = matches!(shown_source, ShownSource::Ambiguous);
        let resolved = {
            let top_source_url = frames[top].source_url.to_utf8();
            let maybe_lookup: Option<bun_sourcemap::mapping::Lookup> = if already_remapped {
                let (source_map, source_index, prefetched_source_code) = match shown_source {
                    ShownSource::Claimed {
                        map,
                        source_index,
                        text,
                    } => (Some(map), source_index, text),
                    ShownSource::Unclaimed | ShownSource::Ambiguous => (None, 0, None),
                };
                Some(bun_sourcemap::mapping::Lookup {
                    mapping: bun_sourcemap::mapping::Mapping {
                        generated: bun_sourcemap::LineColumnOffset::default(),
                        original: bun_sourcemap::LineColumnOffset {
                            lines: bun_sourcemap::Ordinal::from_zero_based(
                                frames[top].position.line.zero_based().max(0),
                            ),
                            columns: bun_sourcemap::Ordinal::from_zero_based(
                                frames[top].position.column.zero_based().max(0),
                            ),
                        },
                        source_index,
                        name_index: -1,
                    },
                    source_map,
                    prefetched_source_code,
                })
            } else {
                self.resolve_source_mapping(
                    top_source_url.slice(),
                    frames[top].position.line,
                    frames[top].position.column,
                    bun_sourcemap::SourceContentHandling::SourceContents,
                    PositionSpace::Original,
                )
            };

            maybe_lookup.map(|lookup| {
                let mapping = lookup.mapping;
                let display_url = if !already_remapped {
                    lookup.display_source_url_if_needed(top_source_url.slice())
                } else {
                    None
                };
                // The text of a source of a module's own source map is in the map or in the file that the map names, and nowhere else.
                let only_external_code = has_ambiguous_source
                    || lookup
                        .source_map
                        .as_deref()
                        .is_some_and(|m| m.has_resolved_source_names);
                let external_code = if *enable_source_code_preview
                    && lookup
                        .source_map
                        .as_deref()
                        .is_some_and(|m| m.is_external())
                {
                    lookup.get_source_code(top_source_url.slice())
                } else {
                    None
                };
                (mapping, display_url, external_code, only_external_code)
            })
        };

        let mut arena_reset = None;
        if let Some((mapping, display_url, external_code, only_external_code)) = resolved {
            if let Some(src) = display_url {
                frames[top].source_url = src.into();
            }

            let code: bun_core::Utf8Bytes<'static> = 'code: {
                if !*enable_source_code_preview {
                    break 'code bun_core::Utf8Bytes::EMPTY;
                }
                if let Some(src) = external_code {
                    break 'code src;
                }
                if top_frame_is_builtin {
                    // Avoid printing "export default 'native'"
                    break 'code bun_core::Utf8Bytes::EMPTY;
                }
                if only_external_code {
                    break 'code bun_core::Utf8Bytes::EMPTY;
                }
                let top_path = frames[top].source_url.to_utf8();
                if crate::compiled_program::is_build_relative_path(top_path.slice()) {
                    break 'code bun_core::Utf8Bytes::EMPTY;
                }
                if crate::compiled_program::is_compiled_module(top_path.slice()) {
                    if !crate::compiled_program::runs_in_place() {
                        break 'code bun_core::Utf8Bytes::EMPTY;
                    }
                    let text = bun_sys::File::read_from(bun_sys::Fd::cwd(), top_path.slice());
                    break 'code bun_core::Utf8Bytes::Owned(text.unwrap_or_default());
                }
                let mut log = bun_ast::Log::default();
                let Ok(original_source) = bun_removable_features::call_removable_or!(
                    RuntimeTranspiler,
                    ReturnDefault,
                    { break 'code bun_core::Utf8Bytes::EMPTY },
                    VirtualMachine::fetch_without_on_load_plugins,
                    self,
                    global,
                    &frames[top].source_url,
                    &bun_core::String::EMPTY,
                    None,
                    &mut log,
                    FetchFlags::PrintSource,
                ) else {
                    // Source is gone; the frames still get remapped below.
                    break 'code bun_core::Utf8Bytes::EMPTY;
                };
                arena_reset = Some(ModuleLoader::ArenaResetGuard::new(self));
                original_source.source_code.into_utf8()
            };
            *source_code = code;
            let code: &'a [u8] = source_code.slice();

            if shows_first_frame && code.is_empty() && !only_external_code {
                exception.collect_source_lines(error_instance, global);
            }

            // Direct copy; both sides are `bun_core::Ordinal`.
            frames[top].position.line = mapping.original.lines;
            frames[top].position.column = mapping.original.columns;
            exception.remapped = true;
            frames[top].remapped = true;

            let last_line = frames[top].position.line.zero_based().max(0);
            if let Some(lines_buf) = bun_core::strings::get_lines_in_text::<
                { crate::zig_exception::SOURCE_LINES_COUNT },
            >(code, last_line as u32)
            {
                let lines = lines_buf.as_slice();
                const N: usize = crate::zig_exception::SOURCE_LINES_COUNT;
                // SAFETY: `Holder` backs both arrays with `[_; SOURCE_LINES_COUNT]`.
                let source_lines =
                    unsafe { bun_core::ffi::slice_mut(exception.stack.source_lines_ptr, N) };
                // SAFETY: `Holder` backs `source_lines_numbers` with `[i32; SOURCE_LINES_COUNT]`.
                let source_line_numbers =
                    unsafe { bun_core::ffi::slice_mut(exception.stack.source_lines_numbers, N) };
                for s in source_lines.iter_mut() {
                    *s = bun_core::StringOrView::EMPTY;
                }
                source_line_numbers.fill(0);

                let take = lines.len().min(N);
                let mut current_line_number = last_line;
                for (i, line) in lines[..take].iter().enumerate() {
                    source_lines[i] = bun_core::StringOrView::from_bytes(line);
                    source_line_numbers[i] = current_line_number;
                    current_line_number -= 1;
                }
                exception.stack.source_lines_len = take as u8;
            }
        } else if shows_first_frame {
            exception.collect_source_lines(error_instance, global);
        }

        if frames.len() > 1 {
            for i in 0..frames.len() {
                // `remapped`: frames parsed back out of a formatted `error.stack`.
                if i == top || frames[i].remapped || frames[i].position.is_invalid() {
                    continue;
                }
                let resolved = {
                    let source_url = frames[i].source_url.to_utf8();
                    self.resolve_source_mapping(
                        source_url.slice(),
                        frames[i].position.line,
                        frames[i].position.column,
                        bun_sourcemap::SourceContentHandling::NoSourceContents,
                        PositionSpace::Original,
                    )
                    .map(|lookup| {
                        (
                            lookup.display_source_url_if_needed(source_url.slice()),
                            lookup,
                        )
                    })
                };
                if let Some((display_url, lookup)) = resolved {
                    if let Some(src) = display_url {
                        frames[i].source_url = src.into();
                    }
                    let mapping = lookup.mapping;
                    frames[i].remapped = true;
                    // Direct copy.
                    frames[i].position.line = mapping.original.lines;
                    frames[i].position.column = mapping.original.columns;
                }
            }
        }
        arena_reset
    }

    /// Prints an already-remapped exception (name, message, stack, source lines) to `writer`.
    pub fn print_externally_remapped_zig_exception(
        &self,
        zig_exception: &mut ZigException<'_>,
        formatter: Option<&mut crate::console_object::Formatter>,
        writer: &mut dyn bun_io::Write,
        allow_side_effects: bool,
        allow_ansi_color: bool,
    ) -> crate::CrateResult<()> {
        let mut default_formatter = crate::console_object::Formatter::new(self.global());
        let f = formatter.unwrap_or(&mut default_formatter);
        let mut recorded = false;
        self.print_error_instance_body(
            zig_exception,
            JSValue::ZERO,
            None,
            f,
            writer,
            allow_ansi_color,
            allow_side_effects,
            &mut recorded,
        )
        // `defer default_formatter.deinit()` → Drop.
    }

    /// JS-value variant of the error printer; see
    /// [`Self::print_error_instance_body`].
    fn print_error_instance_js(
        &self,
        error_instance: JSValue,
        exception_list: Option<&mut ExceptionList>,
        formatter: &mut crate::console_object::Formatter,
        writer: &mut dyn bun_io::Write,
        allow_ansi_color: bool,
        allow_side_effects: bool,
    ) -> crate::CrateResult<()> {
        // Note: stack-safety guard for the Error recursion path.
        // `print_error_instance_body` dispatches on runtime bools, so it
        // carries the union of all
        // branches' locals (every `pretty_write!` expands to two `write!`s).
        // More importantly, `remap_zig_exception` below calls
        // `fetch_without_on_load_plugins` → the transpiler for source-line
        // preview, and on Windows that call tree stack-allocates `PathBuffer`s
        // (`MAX_PATH_BYTES = 98302` vs 4096 on Linux). One cycle can therefore
        // exceed the default 256 KB headroom `is_safe_to_recurse()` leaves, so
        // re-check here with an extra `MAX_PATH_BYTES * 3` of slack on Windows
        // to cover the transpiler's nested path buffers — same parity-level
        // protection the Object path gets from C++ `forEachProperty`'s
        // `vm.isSafeToRecurse()`.
        let extra_headroom: usize = if cfg!(windows) {
            // 3× PathBuffer ≈ 288 KB — empirically enough for the
            // `remap_zig_exception` → `transpile_source_code` chain on the
            // 16K-deep Error test (`bun-inspect.test.ts`).
            bun_paths::MAX_PATH_BYTES * 3
        } else {
            0
        };
        if !formatter
            .stack_check
            .is_safe_to_recurse_with_extra(extra_headroom)
        {
            formatter.failed = true;
            if formatter.can_throw_stack_overflow {
                let _ = self.global().throw_stack_overflow();
            }
            return Ok(());
        }

        if error_instance.is_cell()
            && error_instance.js_type() == crate::JSType::ErrorInstance
            && formatter.visited_contains(error_instance)
        {
            writer.write_all(if allow_ansi_color {
                bun_core::pretty_fmt!("<r><cyan>[Circular]<r>", true).as_bytes()
            } else {
                bun_core::pretty_fmt!("<r><cyan>[Circular]<r>", false).as_bytes()
            })?;
            return Ok(());
        }

        // Declared before the holder, whose source lines borrow it.
        let mut source_code = bun_core::Utf8Bytes::EMPTY;
        // Note: `Holder` is ~4 KB (32 ZigStackFrames + 6 source lines +
        // ZigException). It sits next to the large runtime-dispatched body, so
        // box it to keep the per-level recursion frame small enough for the
        // 16K-deep `bun-inspect.test.ts` Error chain on Windows debug.
        let mut exception_holder = Box::new(crate::zig_exception::Holder::init());
        let exception = exception_holder.zig_exception();

        let _arena_reset = self.remap_zig_exception(
            exception,
            error_instance,
            exception_list,
            &mut source_code,
            formatter.error_display_level != crate::console_object::ErrorDisplayLevel::Warn,
        );
        error_instance.ensure_still_alive();

        let mut recorded = false;
        let result = self.print_error_instance_body(
            exception,
            error_instance,
            None, // Note: `exception_list` was already
            // consumed by `remap_zig_exception` above (only writer).
            formatter,
            writer,
            allow_ansi_color,
            allow_side_effects,
            &mut recorded,
        );
        if recorded {
            formatter.visited_remove(error_instance);
        }
        result
    }

    /// Shared error-printer body for both the JS-value
    /// (`error_instance != .zero`) and pre-built-exception
    /// (`error_instance == .zero`) modes. Renders source-line previews, the
    /// name/message line, owned-property dump, stack trace, and the `cause:` /
    /// AggregateError chain.
    #[allow(clippy::too_many_arguments)]
    fn print_error_instance_body(
        &self,
        exception: &mut ZigException<'_>,
        error_instance: JSValue,
        exception_list: Option<&mut ExceptionList>,
        formatter: &mut crate::console_object::Formatter,
        writer: &mut dyn bun_io::Write,
        allow_ansi_color: bool,
        allow_side_effects: bool,
        recorded: &mut bool,
    ) -> crate::CrateResult<()> {
        use crate::JSType;
        use crate::console_object::formatter::TagOptions;
        use crate::console_object::{Tag, TagPayload};

        let prev_had_errors = self.had_errors.get();
        let _had_errors = self.had_errors.set_for_scope(true);

        if allow_side_effects {
            if let Some(debugger) = self.debugger.get() {
                debugger.lifecycle_reporter_agent.report_error(exception);
            }
            if let Some(cb) = self.on_print_error_zig_exception.get() {
                cb(exception);
            }
        }

        // Defer the GitHub-annotation print to scope exit.
        struct DeferGhAnnotation<'e, 'a> {
            run: bool,
            exception: &'e ZigException<'a>,
        }
        impl Drop for DeferGhAnnotation<'_, '_> {
            fn drop(&mut self) {
                if self.run {
                    VirtualMachine::print_github_annotation(self.exception);
                }
            }
        }
        let _defer_gh = DeferGhAnnotation {
            run: allow_side_effects && bun_core::Output::is_github_action(),
            exception: &*exception,
        };

        // `pretty_fmt!` takes a `const` color parameter, so route the runtime
        // `allow_ansi_color` bool through a local wrapper.
        macro_rules! pretty_write {
            ($w:expr, $fmt:literal $(, $arg:expr)* $(,)?) => {
                if allow_ansi_color {
                    write!($w, bun_core::pretty_fmt!($fmt, true) $(, $arg)*)
                } else {
                    write!($w, bun_core::pretty_fmt!($fmt, false) $(, $arg)*)
                }
            };
        }
        #[inline]
        fn count_digits(n: i32) -> u64 {
            bun_core::fmt::digit_count(n) as u64
        }

        // This is a longer number than necessary because we don't handle this
        // case very well — at the very least, we shouldn't dump 100 KB of
        // minified code into your terminal.
        const MAX_LINE_LENGTH_WITH_DIVOT: usize = 512;
        const MAX_LINE_LENGTH: usize = 1024;

        // SAFETY: `source_lines_numbers[..source_lines_len]` is the
        // caller-owned buffer (see ZigStackTrace contract).
        let line_numbers = exception.stack.source_line_numbers();
        let max_line: i32 = line_numbers.iter().copied().fold(-1, i32::max);
        let max_line_number_pad = count_digits(max_line + 1);

        let mut source_lines = exception.stack.source_line_iterator();
        let mut last_pad: u64 = 0;
        while let Some(source) = source_lines.until_last() {
            let display_line = source.line + 1;
            let int_size = count_digits(display_line);
            let pad = max_line_number_pad.saturating_sub(int_size);
            last_pad = pad;
            writer.splat_byte_all(b' ', pad as usize)?;

            let trimmed = source.trimmed_text();
            let clamped = &trimmed[..trimmed.len().min(MAX_LINE_LENGTH)];

            let hl = bun_core::fmt::fmt_javascript(
                clamped,
                bun_core::fmt::HighlighterOptions {
                    enable_colors: allow_ansi_color,
                    ..Default::default()
                },
            );
            if clamped.len() != trimmed.len() {
                if allow_ansi_color {
                    pretty_write!(
                        writer,
                        "<r><b>{} |<r> {}<r><d> | ... truncated <r>\n",
                        display_line,
                        hl
                    )?;
                } else {
                    pretty_write!(writer, "<r><b>{} |<r> {}\n", display_line, hl)?;
                }
            } else {
                pretty_write!(writer, "<r><b>{} |<r> {}\n", display_line, hl)?;
            }
            drop(source.text);
        }
        let _ = last_pad;

        let name = &exception.name;
        let message = &exception.message;

        let is_error_instance = error_instance != JSValue::ZERO
            && error_instance.is_cell()
            && error_instance.js_type() == JSType::ErrorInstance;
        let global_ref = self.global();
        // Holds the owning `bun_core::String` so the latin1 view below stays
        // live for this fn.
        let code_string: Option<bun_core::String>;
        let code: Option<&[u8]> = if is_error_instance {
            // SAFETY: `is_error_instance` ⇒ `get_object()` is `Some`.
            let obj = unsafe { error_instance.get_object().unwrap_unchecked() };
            if let Some(code_value) = obj.get_code_property_vm_inquiry(global_ref) {
                // Not `is_string()`: converting a String object runs its `toString` /
                // `Symbol.toPrimitive`. The property loop below prints one.
                if code_value.is_string_literal() {
                    match code_value.to_bun_string(global_ref) {
                        Ok(s) if s.is_8bit() => {
                            code_string = Some(s);
                            code_string.as_ref().map(|s| s.latin1())
                        }
                        Ok(_) => None,
                        // A primitive string only fails to convert when it is a rope
                        // that cannot be resolved.
                        Err(_) => bun_core::out_of_memory(),
                    }
                } else {
                    None
                }
            } else {
                None
            }
        } else {
            None
        };

        let mut did_print_name = false;
        if let Some(source) = source_lines.next() {
            'brk: {
                if source.text.slice().is_empty() {
                    break 'brk;
                }

                let frames = exception.stack.frames();
                let mut top_frame: Option<&crate::ZigStackFrame<'_>> = frames.first();
                if self.hide_bun_stackframes.get() {
                    for frame in frames {
                        if frame.position.is_invalid() || frame.is_in_builtin_module() {
                            continue;
                        }
                        top_frame = Some(frame);
                        break;
                    }
                }

                let trimmed = source.trimmed_text();

                if top_frame.is_none() || top_frame.unwrap().position.is_invalid() {
                    did_print_name = true;
                    let clamped = &trimmed[..trimmed.len().min(MAX_LINE_LENGTH)];
                    let hl = bun_core::fmt::fmt_javascript(
                        clamped,
                        bun_core::fmt::HighlighterOptions {
                            enable_colors: allow_ansi_color,
                            ..Default::default()
                        },
                    );
                    if clamped.len() != trimmed.len() {
                        if allow_ansi_color {
                            pretty_write!(
                                writer,
                                "<r><b>- |<r> {}<r><d> | ... truncated <r>\n",
                                hl
                            )?;
                        } else {
                            pretty_write!(writer, "<r><b>- |<r> {}\n", hl)?;
                        }
                    } else {
                        pretty_write!(writer, "<r><d>- |<r> {}\n", hl)?;
                    }
                    Self::print_error_name_and_message(
                        name,
                        message,
                        !exception.browser_url.is_empty(),
                        code,
                        writer,
                        allow_ansi_color,
                        formatter.error_display_level,
                    )?;
                } else if let Some(top) = top_frame {
                    did_print_name = true;
                    let display_line = source.line + 1;
                    let int_size = count_digits(display_line);
                    let pad = max_line_number_pad.saturating_sub(int_size);
                    writer.splat_byte_all(b' ', pad as usize)?;

                    let clamped = &trimmed[..trimmed.len().min(MAX_LINE_LENGTH)];
                    let hl = bun_core::fmt::fmt_javascript(
                        clamped,
                        bun_core::fmt::HighlighterOptions {
                            enable_colors: allow_ansi_color,
                            ..Default::default()
                        },
                    );
                    if clamped.len() != trimmed.len() {
                        if allow_ansi_color {
                            pretty_write!(
                                writer,
                                "<r><b>{} |<r> {}<r><d> | ... truncated <r>\n\n",
                                display_line,
                                hl
                            )?;
                        } else {
                            pretty_write!(writer, "<r><b>{} |<r> {}\n\n", display_line, hl)?;
                        }
                    } else {
                        pretty_write!(writer, "<r><b>{} |<r> {}\n", display_line, hl)?;

                        let col = top.position.column.zero_based();
                        if clamped.len() < MAX_LINE_LENGTH_WITH_DIVOT
                            || (col as usize) > MAX_LINE_LENGTH_WITH_DIVOT
                        {
                            let indent =
                                max_line_number_pad + b" | ".len() as u64 + col.max(0) as u64;
                            writer.splat_byte_all(b' ', indent as usize)?;
                            pretty_write!(writer, "<red><b>^<r>\n")?;
                        } else {
                            writer.write_all(b"\n")?;
                        }
                    }
                    Self::print_error_name_and_message(
                        name,
                        message,
                        !exception.browser_url.is_empty(),
                        code,
                        writer,
                        allow_ansi_color,
                        formatter.error_display_level,
                    )?;
                }
            }
            drop(source.text);
        }

        if !did_print_name {
            Self::print_error_name_and_message(
                name,
                message,
                !exception.browser_url.is_empty(),
                code,
                writer,
                allow_ansi_color,
                formatter.error_display_level,
            )?;
        }

        let mut errors_to_append: Vec<crate::ProtectedJSValue> = Vec::new();

        if is_error_instance {
            let mut saw_cause = false;
            // SAFETY: `is_error_instance` ⇒ object.
            let error_obj = unsafe { error_instance.get_object().unwrap_unchecked() };
            let iterator = crate::JSPropertyIterator::init(
                global_ref,
                error_obj,
                crate::JSPropertyIteratorOptions {
                    include_value: true,
                    skip_empty_name: true,
                    own_properties_only: true,
                    observable: false,
                    only_non_index_properties: true,
                    include_symbols: true,
                },
            )?;
            let longest_name = iterator.get_longest_property_name().min(10);
            let mut is_first_property = true;
            while let Some((field, value)) = iterator.next()? {
                if field.eq_ascii(b"message") || field.eq_ascii(b"name") || field.eq_ascii(b"stack")
                {
                    continue;
                }
                if field.eq_ascii(b"code") && code.is_some() {
                    continue;
                }

                let kind = value.js_type();
                let circular = kind == JSType::ErrorInstance
                    && (value == error_instance || formatter.visited_contains(value));
                if kind == JSType::ErrorInstance && !prev_had_errors && !circular {
                    if field.eq_ascii(b"cause") {
                        saw_cause = true;
                    }
                    errors_to_append.push(value.protected());
                } else if kind.is_object()
                    || kind.is_array()
                    || value.is_primitive()
                    || kind.is_string_like()
                {
                    if circular && field.eq_ascii(b"cause") {
                        saw_cause = true;
                    }
                    if !*recorded && !value.is_primitive() {
                        *recorded = formatter.visited_insert(error_instance);
                    }
                    let prev_disable_inspect_custom = formatter.disable_inspect_custom;
                    let prev_quote_strings = formatter.quote_strings;
                    let prev_max_depth = formatter.max_depth;
                    let prev_outer_max_depth = formatter.outer_max_depth;
                    let prev_format_buffer_as_text = formatter.format_buffer_as_text;
                    formatter.depth += 1;
                    formatter.format_buffer_as_text = true;
                    formatter.outer_max_depth = Some(formatter.error_chain_max_depth());
                    formatter.max_depth = formatter.depth;
                    formatter.quote_strings = true;
                    formatter.disable_inspect_custom = true;
                    // Hand-rolled drop guard restores the formatter state.
                    struct RestoreFmt<'a, 'f> {
                        f: &'a mut crate::console_object::Formatter<'f>,
                        d: bool,
                        q: bool,
                        m: u16,
                        o: Option<u16>,
                        b: bool,
                    }
                    impl Drop for RestoreFmt<'_, '_> {
                        fn drop(&mut self) {
                            self.f.depth -= 1;
                            self.f.max_depth = self.m;
                            self.f.outer_max_depth = self.o;
                            self.f.quote_strings = self.q;
                            self.f.disable_inspect_custom = self.d;
                            self.f.format_buffer_as_text = self.b;
                        }
                    }
                    let restore = RestoreFmt {
                        f: formatter,
                        d: prev_disable_inspect_custom,
                        q: prev_quote_strings,
                        m: prev_max_depth,
                        o: prev_outer_max_depth,
                        b: prev_format_buffer_as_text,
                    };
                    let formatter = &mut *restore.f;

                    let pad_left = longest_name.saturating_sub(field.length());
                    is_first_property = false;
                    writer.splat_byte_all(b' ', pad_left)?;
                    pretty_write!(writer, " {}<r><d>:<r> ", field)?;

                    if allow_side_effects && global_ref.has_exception() {
                        global_ref.clear_exception();
                    }

                    let tag = Tag::get_advanced(
                        value,
                        global_ref,
                        TagOptions::DISABLE_INSPECT_CUSTOM | TagOptions::HIDE_GLOBAL,
                    )?;
                    let _ = if allow_ansi_color {
                        formatter.format::<true>(tag, writer, value, global_ref)
                    } else {
                        formatter.format::<false>(tag, writer, value, global_ref)
                    };

                    if allow_side_effects {
                        if global_ref.has_exception() {
                            global_ref.clear_exception();
                        }
                    } else if global_ref.has_exception() || formatter.failed {
                        return Ok(());
                    }

                    pretty_write!(writer, "<r><d>,<r>\n")?;
                }
            }

            if let Some(code_str) = code {
                let pad_left = longest_name.saturating_sub(b"code".len());
                is_first_property = false;
                writer.splat_byte_all(b' ', pad_left)?;
                pretty_write!(
                    writer,
                    " code<r><d>:<r> <green>{}<r>\n",
                    bun_core::fmt::quote(code_str)
                )?;
            }

            // "cause" is not enumerable, so the above loop won't see it.
            if !saw_cause {
                let key = bun_core::String::static_("cause");
                if let Some(cause) = error_instance.get_own(global_ref, &key)? {
                    if cause.is_cell() && cause.js_type() == JSType::ErrorInstance {
                        if cause == error_instance || formatter.visited_contains(cause) {
                            let pad_left = longest_name.saturating_sub(b"cause".len());
                            is_first_property = false;
                            writer.splat_byte_all(b' ', pad_left)?;
                            pretty_write!(
                                writer,
                                " cause<r><d>:<r> <r><cyan>[Circular]<r><r><d>,<r>\n"
                            )?;
                        } else {
                            errors_to_append.push(cause.protected());
                        }
                    }
                }
            }

            if !is_first_property {
                writer.write_all(b"\n")?;
            }
        } else if error_instance != JSValue::ZERO {
            // If you do `reportError([1,2,3])` we should still show something.
            let tag = Tag::get_advanced(
                error_instance,
                global_ref,
                TagOptions::DISABLE_INSPECT_CUSTOM | TagOptions::HIDE_GLOBAL,
            )?;
            if !matches!(tag.tag, TagPayload::NativeCode) {
                // Nested values skip custom inspect too, like an Error's properties.
                let prev_disable_inspect_custom = formatter.disable_inspect_custom;
                formatter.disable_inspect_custom = true;
                let _ = if allow_ansi_color {
                    formatter.format::<true>(tag, writer, error_instance, global_ref)
                } else {
                    formatter.format::<false>(tag, writer, error_instance, global_ref)
                };
                formatter.disable_inspect_custom = prev_disable_inspect_custom;
                // An exception thrown while printing must not replace the one being reported.
                if global_ref.has_exception() && global_ref.clear_exception_except_termination() {
                    pretty_write!(writer, "<r><d>[threw while printing]<r>")?;
                }
                writer.write_all(b"\n")?;
            }
        }

        Self::print_stack_trace(writer, &exception.stack, allow_ansi_color)?;

        if !exception.browser_url.is_empty() {
            pretty_write!(
                writer,
                "    <d>from <r>browser tab <magenta>{}<r>\n",
                exception.browser_url
            )?;
        }

        if !*recorded && !errors_to_append.is_empty() {
            *recorded = formatter.visited_insert(error_instance);
        }

        let mut exception_list = exception_list;
        for err in &errors_to_append {
            writer.write_all(b"\n")?;
            let depth = formatter.depth.saturating_add(1);
            let mut formatter = SetForScope::new(&mut *formatter, |f| &mut f.depth, depth);
            if depth > formatter.error_chain_max_depth() {
                pretty_write!(writer, "<r><cyan>[Error ...]<r>")?;
            } else {
                self.print_error_instance_js(
                    err.value(),
                    exception_list.as_deref_mut(),
                    &mut formatter,
                    writer,
                    allow_ansi_color,
                    allow_side_effects,
                )?;
            }
        }

        Ok(())
    }

    fn print_error_name_and_message(
        name: &bun_core::String,
        message: &bun_core::String,
        is_browser_error: bool,
        optional_code: Option<&[u8]>,
        writer: &mut dyn bun_io::Write,
        allow_ansi_color: bool,
        error_display_level: crate::console_object::ErrorDisplayLevel,
    ) -> crate::CrateResult<()> {
        use crate::console_object::Colon;
        macro_rules! pretty_write {
            ($fmt:literal $(, $arg:expr)* $(,)?) => {
                if allow_ansi_color {
                    write!(writer, bun_core::pretty_fmt!($fmt, true) $(, $arg)*)
                } else {
                    write!(writer, bun_core::pretty_fmt!($fmt, false) $(, $arg)*)
                }
            };
        }
        if is_browser_error {
            writer.write_all(bun_core::pretty_fmt!("<red>frontend<r> ", true).as_bytes())?;
        }
        if !name.is_empty() && !message.is_empty() {
            let (display_name, display_message) = if name.eq_ascii(b"Error") {
                'brk: {
                    if let Some(code) = optional_code {
                        if bun_core::is_all_ascii(code) {
                            let has_prefix = if message.is_utf16() {
                                let msg_chars = message.utf16();
                                msg_chars.len() > code.len() + 2 + 1
                                    && code
                                        .iter()
                                        .zip(msg_chars.iter())
                                        .all(|(&a, &b)| u16::from(a) == b)
                                    && msg_chars[code.len()] == u16::from(b':')
                                    && msg_chars[code.len() + 1] == u16::from(b' ')
                            } else {
                                let msg_chars = message.latin1();
                                msg_chars.len() > code.len() + 2 + 1
                                    && bun_core::strings::eql_long(&msg_chars[..code.len()], code)
                                    && msg_chars[code.len()] == b':'
                                    && msg_chars[code.len() + 1] == b' '
                            };
                            if has_prefix {
                                break 'brk (
                                    bun_core::StringView::from_bytes(code),
                                    message.substring(code.len() + 2),
                                );
                            }
                        }
                    }
                    (
                        bun_core::StringView::EMPTY,
                        bun_core::StringView::new(message),
                    )
                }
            } else {
                (
                    bun_core::StringView::new(name),
                    bun_core::StringView::new(message),
                )
            };
            pretty_write!(
                "{}<b>{}<r>\n",
                error_display_level.formatter(&display_name, allow_ansi_color, Colon::IncludeColon),
                display_message,
            )?;
        } else if !name.is_empty() {
            writeln!(
                writer,
                "{}",
                error_display_level.formatter(name, allow_ansi_color, Colon::IncludeColon)
            )?;
        } else if !message.is_empty() {
            pretty_write!(
                "{}<b>{}<r>\n",
                error_display_level.formatter(
                    &bun_core::String::EMPTY,
                    allow_ansi_color,
                    Colon::IncludeColon
                ),
                message,
            )?;
        } else {
            pretty_write!(
                "{}\n",
                error_display_level.formatter(
                    &bun_core::String::EMPTY,
                    allow_ansi_color,
                    Colon::ExcludeColon
                ),
            )?;
        }
        Ok(())
    }

    /// Emits a GitHub Actions `::error` annotation for the exception when running in CI.
    #[cold]
    #[inline(never)]
    pub(crate) fn print_github_annotation(exception: &ZigException<'_>) {
        use crate::zig_stack_frame::LineColumn;
        let name = &exception.name;
        let message = &exception.message;
        let frames = exception.stack.frames();
        let top_frame = frames.first();
        let dir = bun_core::env_var::GITHUB_WORKSPACE::get()
            .unwrap_or_else(|| bun_bundler::bun_fs::FileSystem::get().top_level_dir());
        bun_core::Output::flush();

        let writer = bun_core::Output::error_writer();

        let mut has_location = false;
        if let Some(frame) = top_frame {
            if !frame.position.is_invalid() {
                let source_url = frame.source_url.to_utf8();
                let file = crate::ZigStackFrame::relative_source_url(dir, source_url.slice());
                let _ = write!(
                    writer,
                    "\n::error file={},line={},col={},title=",
                    bun_core::fmt::github_action_property(&file),
                    frame.position.line.one_based(),
                    frame.position.column.one_based(),
                );
                has_location = true;
            }
        }
        if !has_location {
            let _ = writer.write_all(b"\n::error title=");
        }

        if name.is_empty() || name.eq_ascii(b"Error") {
            let _ = writer.write_all(b"error");
        } else {
            let name_utf8 = name.to_utf8();
            let _ = write!(
                writer,
                "{}",
                bun_core::fmt::github_action_property(name_utf8.slice())
            );
        }

        if !message.is_empty() {
            let message_slice = message.to_utf8();
            let msg = message_slice.slice();
            let mut cursor: u32 = 0;
            if let Some(i) = bun_core::strings::index_of_char(msg, b'\n') {
                cursor = i + 1;
                let _ = write!(
                    writer,
                    ": {}::",
                    bun_core::fmt::github_action_property(&msg[..i as usize])
                );
            } else {
                let _ = write!(writer, ": {}::", bun_core::fmt::github_action_property(msg));
            }
            // Skip past the next newline.
            if let Some(i) = bun_core::strings::index_of_char(&msg[cursor as usize..], b'\n') {
                cursor += i + 1;
            }
            if cursor > 0 {
                let _ = write!(
                    writer,
                    "{}",
                    bun_core::fmt::github_action(&msg[cursor as usize..])
                );
            }
        } else {
            let _ = writer.write_all(b"::");
        }

        if top_frame.is_some() {
            // SAFETY: per-thread VM.
            let vm = VirtualMachine::get();
            let origin = if vm.is_from_devserver {
                Some(&vm.origin)
            } else {
                None
            };
            for frame in frames {
                let source_url = frame.source_url.to_utf8();
                let file: &[u8] =
                    &crate::ZigStackFrame::relative_source_url(dir, source_url.slice());
                let func = frame.function_name.to_utf8();
                if file.is_empty() && func.slice().is_empty() {
                    continue;
                }
                let (name_str, loc_str) = {
                    use core::fmt::Write as _;
                    let mut name_str = String::new();
                    let _ = write!(name_str, "{}", frame.name_formatter(false));
                    let mut loc_str = String::new();
                    let _ = write!(
                        loc_str,
                        "{}",
                        frame.source_url_formatter(file, origin, LineColumn::Include, false)
                    );
                    (name_str, loc_str)
                };
                if !name_str.is_empty() {
                    let _ = write!(
                        writer,
                        "%0A      at {} ({})",
                        bun_core::fmt::github_action(name_str.as_bytes()),
                        bun_core::fmt::github_action(loc_str.as_bytes()),
                    );
                } else {
                    let _ = write!(
                        writer,
                        "%0A      at {}",
                        bun_core::fmt::github_action(loc_str.as_bytes()),
                    );
                }
            }
        }

        let _ = writer.write_all(b"\n");
        let _ = writer.flush();
    }

    /// Looks up the source-map mapping for `path` at `line:column`.
    pub(crate) fn resolve_source_mapping(
        &self,
        path: &[u8],
        line: bun_core::Ordinal,
        column: bun_core::Ordinal,
        source_handling: bun_sourcemap::SourceContentHandling,
        space: PositionSpace,
    ) -> Option<bun_sourcemap::mapping::Lookup> {
        if let Some(lookup) =
            self.source_mappings
                .resolve_mapping(path, line, column, source_handling, space)
        {
            return Some(lookup);
        }

        // Standalone-module-graph fallback: the sourcemap load reaches into
        // `bun_standalone_graph::{Graph,File,LazySourceMap}` (higher tier);
        // dispatch through [`RuntimeHooks::load_standalone_sourcemap`] per
        // §Dispatch (cold path — one-time decode then cached below).
        // Gate only — the hook reaches the concrete graph via its own
        // singleton, not via this trait object.
        let _ = self.standalone_module_graph?;
        let hooks = runtime_hooks()?;
        let map = (hooks.load_standalone_sourcemap)(path)?;

        (self.source_mappings).put_parsed(path, std::sync::Arc::clone(&map));

        let mapping = map.find_mapping(line, column)?;

        Some(bun_sourcemap::mapping::Lookup {
            mapping,
            source_map: Some(map),
            prefetched_source_code: None,
        })
    }
}

fn is_error_like(global_object: &JSGlobalObject, reason: JSValue) -> JsResult<bool> {
    jsc::from_js_host_call_generic(global_object, || {
        Bun__promises__isErrorLike(global_object, reason)
    })
}

/// What `--unhandled-rejections=strict|throw` hand to the uncaught-exception path for `reason`. If describing the
/// rejection itself throws (a hostile Proxy under isErrorLike, an OOM resolving a rope), that failure does not
/// replace the thing being reported: the rejection is the user's bug, so it is reported as-is — unless what was
/// thrown is a termination, which has to win.
fn unhandled_rejection_as_uncaught_error(
    global_object: &JSGlobalObject,
    reason: JSValue,
) -> JSValue {
    match wrap_unhandled_rejection_error_for_uncaught_exception(global_object, reason) {
        Ok(wrapped) => wrapped,
        Err(e) => {
            let secondary = global_object.take_exception(e);
            if secondary.is_termination_exception() {
                secondary
            } else {
                reason
            }
        }
    }
}

fn wrap_unhandled_rejection_error_for_uncaught_exception(
    global_object: &JSGlobalObject,
    reason: JSValue,
) -> JsResult<JSValue> {
    if is_error_like(global_object, reason)? {
        return Ok(reason);
    }
    let reason_str = jsc::from_js_host_call_generic(global_object, || {
        Bun__noSideEffectsToString(global_object.vm(), global_object, reason)
    })?;
    const MSG_1: &str = "This error originated either by throwing inside of an async function \
        without a catch block, or by rejecting a promise which was not handled with .catch(). \
        The promise rejected with the reason \"";
    if let Some(reason_str) = reason_str.as_string() {
        let view = reason_str.view(global_object)?;
        return Ok(global_object
            .err(
                crate::ErrorCode::ERR_UNHANDLED_REJECTION,
                format_args!("{MSG_1}{view}\"."),
            )
            .to_js());
    }
    Ok(global_object
        .err(
            crate::ErrorCode::ERR_UNHANDLED_REJECTION,
            format_args!("{MSG_1}undefined\"."),
        )
        .to_js())
}

/// Keeps a resolve made inside an `onResolve` callback from inheriting the outer resolve's state.
struct OnResolveScope<'a> {
    vm: &'a VirtualMachine,
    was_in_on_resolve: bool,
    custom_dir_paths: Option<&'static [bun_core::String]>,
    resolves_for_code_from_disk: bool,
}

impl<'a> OnResolveScope<'a> {
    fn enter(vm: &'a VirtualMachine) -> Self {
        vm.transpiler.with_mut(|t| Self {
            vm,
            was_in_on_resolve: vm.is_in_on_resolve.replace(true),
            custom_dir_paths: t.resolver.custom_dir_paths.take(),
            resolves_for_code_from_disk: core::mem::take(
                &mut t.resolver.resolves_for_code_from_disk,
            ),
        })
    }
}

impl Drop for OnResolveScope<'_> {
    fn drop(&mut self) {
        self.vm.is_in_on_resolve.set(self.was_in_on_resolve);
        self.vm.transpiler.with_mut(|t| {
            t.resolver.custom_dir_paths = self.custom_dir_paths;
            t.resolver.resolves_for_code_from_disk = self.resolves_for_code_from_disk;
        });
    }
}

/// `None` when no `Bun.plugin()` `onResolve` callback claimed the specifier.
fn run_on_resolve(
    global: &JSGlobalObject,
    specifier: &bun_core::String,
    importer: &bun_core::String,
    importer_is_a_file: bool,
    mode: ResolveMode,
) -> JsResult<Option<Result<bun_core::String, JSValue>>> {
    let (in_file_namespace, in_another_namespace) = global.has_on_resolve();
    if !in_file_namespace && !in_another_namespace {
        return Ok(None);
    }
    let specifier = specifier.to_utf8();
    let (namespace, path) = ModuleLoader::namespace_and_path(&specifier);
    let namespace: &[u8] = if namespace == b"file" { b"" } else { namespace };
    let vm = global.bun_vm();
    // "virtual:thing" is offered as "thing" in namespace "virtual", then as "virtual:thing" in namespace "file".
    let asks_namespace = in_another_namespace && !namespace.is_empty();
    // Without an extension, skip builtins and anything a callback resolves, or a catch-all filter would recurse forever.
    let asks_file_namespace = in_file_namespace
        && !specifier.is_empty()
        && ((namespace.is_empty() && ModuleLoader::has_extension_or_namespace(&specifier))
            || !(vm.is_in_on_resolve.get() || ModuleLoader::bun_aliases_get(&specifier).is_some()))
        // If an `onLoad` in namespace "virtual" matches "thing", "virtual:thing" is already a module key.
        && !(namespace.len() > 1 && global.has_on_load(&specifier)?);
    if !asks_namespace && !asks_file_namespace {
        return Ok(None);
    }
    // The importer's key ends in the query it was imported with.
    let importer_with_query = importer.to_utf8();
    let importer = match bun_core::strings::index_of_char_usize(&importer_with_query, b'?') {
        Some(query) => &importer_with_query[..query],
        None => &importer_with_query[..],
    };
    // import(), require() and import.meta name a module whose key isn't a path (`namespace:path`) as `/namespace:path`. An importer is a loaded module, so the loader knows whether that key or a file is meant; a file is never split at a colon.
    let is_loaded =
        |key: &[u8]| global.is_key_of_loaded_module(&bun_core::StringView::borrow_utf8(key));
    let importer_key = match (
        importer.strip_prefix(b"/"),
        importer_with_query.strip_prefix(b"/"),
    ) {
        (Some(key), Some(key_with_query))
            if !ModuleLoader::namespace_and_path(key).0.is_empty()
                && (is_loaded(key_with_query)? || is_loaded(key)?) =>
        {
            key
        }
        _ => importer,
    };
    let importer_namespace = match ModuleLoader::namespace_and_path(importer_key).0 {
        _ if bun_paths::is_absolute(importer_key) => &b"file"[..],
        b"" => &b"file"[..],
        namespace => namespace,
    };
    let resolve_dir = match importer_namespace {
        b"file" if importer_is_a_file => bun_paths::dirname(importer).unwrap_or(importer),
        b"file" => importer,
        _ => b"",
    };
    let importer_namespace = bun_core::StringView::borrow_utf8(importer_namespace);
    let resolve_dir = bun_core::StringView::borrow_utf8(resolve_dir);
    let importer = bun_core::StringView::borrow_utf8(importer);
    let _scope = OnResolveScope::enter(vm);
    let mut answer = None;
    if asks_namespace {
        answer = global.run_on_resolve_plugins(
            &bun_core::StringView::from_bytes(namespace),
            &bun_core::StringView::borrow_utf8(path),
            &importer,
            &importer_namespace,
            &resolve_dir,
            mode,
        )?;
    }
    if answer.is_none() && asks_file_namespace {
        answer = global.run_on_resolve_plugins(
            &bun_core::String::EMPTY,
            &bun_core::StringView::borrow_utf8(if namespace.is_empty() {
                path
            } else {
                &specifier
            }),
            &importer,
            &importer_namespace,
            &resolve_dir,
            mode,
        )?;
    }
    let Some(on_resolve_plugin) = answer else {
        return Ok(None);
    };
    if !on_resolve_plugin.is_object() {
        return Ok(None);
    }
    let Some(path_value) = on_resolve_plugin.get(global, b"path")? else {
        return Ok(None);
    };
    if path_value.is_empty_or_undefined_or_null() {
        return Ok(None);
    }
    if !path_value.is_string() {
        return Ok(Some(Err(global.create_error_instance(format_args!(
            "Expected \"path\" to be a string in onResolve plugin"
        )))));
    }

    let file_path = path_value.to_bun_string(global)?;

    if file_path.length() == 0 {
        return Ok(Some(Err(global.create_error_instance(format_args!(
            "Expected \"path\" to be a non-empty string in onResolve plugin"
        )))));
    }
    let user_namespace: bun_core::String = 'brk: {
        if let Some(namespace_value) = on_resolve_plugin.get(global, b"namespace")? {
            if !namespace_value.is_string() {
                return Ok(Some(Err(global.create_error_instance(format_args!(
                    "Expected \"namespace\" to be a string"
                )))));
            }

            let namespace_str = namespace_value.to_bun_string(global)?;
            if namespace_str.length() == 0 {
                break 'brk bun_core::String::static_("file");
            }
            if namespace_str.eq_ascii(b"file") {
                break 'brk bun_core::String::static_("file");
            }
            if namespace_str.eq_ascii(b"bun") {
                break 'brk bun_core::String::static_("bun");
            }
            if namespace_str.eq_ascii(b"node") {
                break 'brk bun_core::String::static_("node");
            }
            if namespace_str.index_of_ascii_char(0).is_some() {
                return Err(global.throw_invalid_argument_property_value(
                    b"namespace",
                    Some("a string without null bytes"),
                    namespace_value,
                ));
            }
            break 'brk namespace_str;
        }
        break 'brk bun_core::String::static_("file");
    };

    let key = if !user_namespace.eq_ascii(b"file") {
        bun_core::String::create_format(format_args!("{}:{}", user_namespace, file_path))
    } else if file_path.starts_with_ascii(b"file://") {
        let path = bun_url::path_from_file_url(&file_path);
        if path.is_dead() { file_path } else { path }
    } else {
        file_path
    };
    if key.index_of_ascii_char(0).is_some() {
        return Err(global.throw_invalid_argument_property_value(
            b"path",
            Some("a string without null bytes"),
            path_value,
        ));
    }
    Ok(Some(Ok(key)))
}

/// See [`VirtualMachine::enter_context`].
pub struct ContextScope<'a> {
    vm: &'a VirtualMachine,
    /// The context entered: the dead one's, for a context that is gone.
    context: crate::ContextId,
    /// The async context to restore; empty when entering changed nothing. (On the stack: kept
    /// alive by the conservative scan.)
    previous: JSValue,
    /// The realm `previous` is restored in: the one that was entered. (On the stack, as `previous`.)
    entered: *const JSGlobalObject,
    previous_entered: Option<crate::ContextId>,
}

impl<'a> ContextScope<'a> {
    /// The context this scope entered (the dead one, once that graph's is freed): what native code
    /// that has no `CallFrame` passes to whatever it creates.
    pub fn context(&self) -> &'a crate::ScriptExecutionContext {
        self.vm.context_of(self.context)
    }
}

impl Drop for ContextScope<'_> {
    fn drop(&mut self) {
        self.vm.entered_context.set(self.previous_entered);
        if !self.previous.is_empty() {
            // SAFETY: the realm entered above; it is reachable from this frame until here.
            Bun__ModuleGraph__leaveContext(unsafe { &*self.entered }, self.previous);
        }
    }
}
