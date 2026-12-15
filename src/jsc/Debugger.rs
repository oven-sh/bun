//! `jsc.Debugger` — inspector / test-reporter / lifecycle-agent surface.
//!
//! Type surface (`Debugger`, `AsyncTaskTracker`, `DebuggerId`,
//! `TestReporterAgent`, `LifecycleAgent`, `AsyncCallType`) is real and
//! compiles against the `bun_jsc` crate's available dependency set.
//! `retroactively_report_discovered_tests` reaches into the `bun:test` runner
//! (`bun_runtime::test_runner`) — a forward-dep cycle — so it dispatches
//! through [`RuntimeHooks::retroactively_report_discovered_tests`].

use core::cell::Cell;
use core::ffi::{c_int, c_void};
use core::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use std::borrow::Cow;

use bun_core::{String as BunString, StringView};
use bun_io::KeepAlive;
use bun_io::js_vm_ctx;
use bun_options_types::schema::api::TransformOptions;
use bun_threading::Guarded;
use std::sync::Arc;

use crate::virtual_machine::{VirtualMachine, runtime_hooks};
use crate::{self as jsc, JSGlobalObject, ZigException};

bun_core::declare_scope!(debugger, visible);
bun_core::declare_scope!(TestReporterAgent, visible);
bun_core::declare_scope!(LifecycleAgent, visible);

// ──────────────────────────────────────────────────────────────────────────
// Agent types. `HTTPServerAgent` is the real sibling definition (re-exported
// so `Debugger.http_server_agent` carries `next_server_id` state). Agents
// implemented in higher-tier crates store their per-VM state in the
// type-erased [`ErasedAgentSlot`] below.
// ──────────────────────────────────────────────────────────────────────────

pub use crate::http_server_agent::HTTPServerAgent;

/// Type-erased per-`Debugger` slot for an inspector agent implemented in a
/// higher-tier crate (a forward dep this crate cannot name).
///
/// `agent` is the opaque C++ inspector-agent pointer the backend pushes on
/// domain enable (null while disabled) through a `HOST_EXPORT` defined next
/// to the slot's owner; `sequence` is a free-running counter for the owner's
/// use. `Debugger` only stores the slot — it never interprets either field.
/// The fields are private so every outside access flows through the named
/// accessors below, keeping the owning module's interpretation the only one.
pub struct ErasedAgentSlot {
    agent: Cell<*mut c_void>,
    sequence: Cell<i32>,
}

impl ErasedAgentSlot {
    /// The opaque agent pointer (null while the inspector domain is disabled).
    #[inline]
    pub fn agent_ptr(&self) -> *mut c_void {
        self.agent.get()
    }

    /// SAFETY: `ptr` is null or the agent of the slot's owner, and lives until the next call.
    #[inline]
    pub unsafe fn set_agent_ptr(&self, ptr: *mut c_void) {
        self.agent.set(ptr);
    }

    /// Wrapping post-increment of the owner's free-running counter.
    #[inline]
    pub fn post_increment_sequence(&self) -> i32 {
        let id = self.sequence.get();
        self.sequence.set(id.wrapping_add(1));
        id
    }
}

impl Default for ErasedAgentSlot {
    fn default() -> Self {
        Self {
            agent: Cell::new(core::ptr::null_mut()),
            sequence: Cell::new(0),
        }
    }
}

/// `bun.GenericIndex(i32, Debugger)`
pub enum DebuggerMarker {}
pub type DebuggerId = bun_core::GenericIndex<i32, DebuggerMarker>;

#[derive(Copy, Clone, Eq, PartialEq)]
pub enum Wait {
    Off,
    Shortly,
    Forever,
}

#[derive(Copy, Clone, Eq, PartialEq)]
pub enum Mode {
    /// Bun acts as the server. https://debug.bun.sh/ uses this
    Listen,
    /// Bun connects to this path. The VSCode extension uses this.
    Connect,
}

#[derive(Copy, Clone, Eq, PartialEq)]
pub enum Protocol {
    /// WebKit inspector protocol, spoken by debug.bun.sh and the VSCode extension.
    Jsc,
    /// V8 Chrome DevTools Protocol, spoken by clients of `node:inspector`'s
    /// `inspector.open()` (Chrome DevTools, vscode-js-debug, ...). The
    /// debugger-thread server translates CDP to the JSC protocol.
    NodeInspector,
}

pub struct Debugger {
    // `'static` is genuine: set from `cli::cli_dupe` (process-lifetime CLI
    // arena) — see jsc_hooks.rs. Never freed.
    pub path_or_port: Option<&'static [u8]>,
    // `'static` is genuine: borrowed from process-lifetime env-var storage;
    // default `""`.
    pub from_environment_variable: &'static [u8],
    pub script_execution_context_id: Cell<u32>,
    pub has_waited_for_disconnect: Cell<bool>,
    pub debug_ended: Cell<bool>,
    pub next_debugger_id: Cell<u64>,
    pub poll_ref: KeepAlive,
    pub wait_for_connection: Cell<Wait>,
    // wait_for_connection: bool = false,
    pub set_breakpoint_on_first_line: bool,
    pub has_set_first_breakpoint: AtomicBool,
    pub pauses_on_next_module: AtomicBool,
    pub mode: Mode,
    pub protocol: Protocol,

    pub test_reporter_agent: TestReporterAgent,
    pub lifecycle_reporter_agent: LifecycleAgent,
    pub extension_agent: ErasedAgentSlot,
    pub http_server_agent: HTTPServerAgent,
    pub must_block_until_connected: Cell<bool>,
}

impl Default for Debugger {
    fn default() -> Self {
        Self {
            path_or_port: None,
            from_environment_variable: b"",
            script_execution_context_id: Cell::new(0),
            has_waited_for_disconnect: Cell::new(false),
            debug_ended: Cell::new(false),
            next_debugger_id: Cell::new(1),
            poll_ref: KeepAlive::default(),
            wait_for_connection: Cell::new(Wait::Off),
            set_breakpoint_on_first_line: false,
            has_set_first_breakpoint: AtomicBool::new(false),
            pauses_on_next_module: AtomicBool::new(false),
            mode: Mode::Listen,
            protocol: Protocol::Jsc,
            test_reporter_agent: TestReporterAgent::default(),
            lifecycle_reporter_agent: LifecycleAgent::default(),
            extension_agent: ErasedAgentSlot::default(),
            http_server_agent: HTTPServerAgent::default(),
            must_block_until_connected: Cell::new(false),
        }
    }
}

// SAFETY (safe fn): `JSGlobalObject` is an opaque `UnsafeCell`-backed handle
// (`&` is ABI-identical to non-null `*mut`); `BunString` is a `#[repr(C)]`
// in-param C++ only reads. Remaining args are by-value scalars.
unsafe extern "C" {
    safe fn Bun__createJSDebugger(global: &JSGlobalObject) -> u32;
    safe fn BunDebugger__didFailToListen() -> bool;
    safe fn BunDebugger__notifyWaitingForDebugger(ctx_id: u32);
    safe fn BunDebugger__waitForDebuggerToDisconnect(global: &JSGlobalObject);
    safe fn BunDebugger__workerStartMode(wait_requested: bool) -> WorkerStart;
    safe fn BunDebugger__willStartWorker(
        global: &JSGlobalObject,
        path: &BunString,
        name: Option<&bun_core::WTFStringImplStruct>,
        waits: bool,
    );
    safe fn BunDebugger__serveOnDebuggerThread(ctx_id: u32, url: &BunString);
    safe fn BunDebugger__armPauseOnNextModule();
    safe fn Bun__ensureDebugger(global: &JSGlobalObject, wait: bool);
    safe fn Bun__startJSDebuggerThread(
        global: &JSGlobalObject,
        ctx_id: u32,
        url: &BunString,
        from_env: c_int,
        is_connect: bool,
        is_node_inspector: bool,
        enable_node_cdp: bool,
    );
}

static FUTEX_ATOMIC: AtomicU32 = AtomicU32::new(0);
static HAS_DEBUGGER_THREAD: Guarded<bool> = Guarded::new(false);
/// The contexts that wait for `Runtime.runIfWaitingForDebugger`.
static WAITING_FOR_DEBUGGER: Guarded<Vec<u32>> = Guarded::new(Vec::new());
/// Those of them whose entry point has the `debugger;` of `--inspect-brk`: its pause is "Break on start".
static BREAKING_ON_START: Guarded<Vec<u32>> = Guarded::new(Vec::new());

thread_local! {
    static IS_DEBUGGER_THREAD: Cell<bool> = const { Cell::new(false) };
}

/// True on the thread that serves the inspector.
pub fn is_debugger_thread() -> bool {
    IS_DEBUGGER_THREAD.get()
}

/// What [`Debugger::start`] takes from the debuggee VM's thread. The copy of
/// the debuggee's environment travels next to it and is used up by the VM setup.
struct DebuggerThreadInit {
    debuggee: crate::VmHandle,
    ctx_id: u32,
    mode: Mode,
    protocol: Protocol,
    from_env: &'static [u8],
    path_or_port: Option<Cow<'static, [u8]>>,
}

impl Debugger {
    /// True once, for whichever thread transpiles the entry point.
    pub fn take_breakpoint_on_first_line(&self) -> bool {
        let take = self.set_breakpoint_on_first_line
            && !self.has_set_first_breakpoint.swap(true, Ordering::SeqCst);
        if take {
            self.pauses_on_next_module.store(true, Ordering::SeqCst);
            BunDebugger__armPauseOnNextModule();
        }
        take
    }

    /// `Debugger.waitForDebuggerIfNecessary(vm)` — block on the futex until
    /// `start()` (debugger thread) signals, then run the wait-loop until a
    /// frontend connects (`Debugger__didConnect`) or the deadline elapses.
    pub fn wait_for_debugger_if_necessary(this: &VirtualMachine) {
        bun_removable_features::call_removable!(
            Inspector,
            ReturnDefault,
            Debugger::wait_for_debugger,
            this
        )
    }

    #[inline(never)]
    fn wait_for_debugger(this: &VirtualMachine) {
        let Some(dbg) = this.debugger.get() else {
            return;
        };
        bun_analytics::features::debugger.fetch_add(1, Ordering::Relaxed);
        if !dbg.must_block_until_connected.get() {
            // From here on the console keeps its last messages for a client that comes later.
            if dbg.mode == Mode::Listen {
                Bun__ensureDebugger(this.global(), false);
            }
            return;
        }
        let (ctx_id, wait) = (
            dbg.script_execution_context_id.get(),
            dbg.wait_for_connection.get(),
        );
        // Reset `must_block_until_connected` on every exit path.
        scopeguard::defer! {
            clear_waiting_context(ctx_id);
            dbg.must_block_until_connected.set(false);
        }

        bun_core::scoped_log!(debugger, "spin");
        Debugger::wait_for_thread_startup();
        if bun_core::Environment::ENABLE_LOGS {
            bun_core::scoped_log!(
                debugger,
                "waitForDebugger: {}",
                bun_core::Output::ElapsedFormatter {
                    colors: bun_core::Output::enable_ansi_colors_stderr(),
                    duration_ns: u64::try_from(
                        (bun_core::time::nano_timestamp() - bun_core::start_time()).max(0),
                    )
                    .unwrap_or(u64::MAX),
                }
            );
        }

        Bun__ensureDebugger(this.global(), wait != Wait::Off);

        // Sleep up to 30ms for automatic inspection.
        const WAIT_FOR_CONNECTION_DELAY_MS: i64 = 30;

        let deadline: bun_core::Timespec = if wait == Wait::Shortly {
            bun_core::Timespec::now(bun_core::TimespecMockMode::ForceRealTime)
                .add_ms(WAIT_FOR_CONNECTION_DELAY_MS)
        } else {
            // Placeholder — never read on the `.forever` path.
            bun_core::Timespec { sec: 0, nsec: 0 }
        };

        while dbg.wait_for_connection.get() != Wait::Off {
            this.event_loop().tick();
            // Re-read after `tick()` — `Debugger__didConnect` may have flipped it.
            match dbg.wait_for_connection.get() {
                Wait::Forever => {
                    this.event_loop().auto_tick_active();

                    if bun_core::Environment::ENABLE_LOGS {
                        bun_core::scoped_log!(
                            debugger,
                            "waited: {}ns",
                            (bun_core::time::nano_timestamp() - bun_core::start_time()) as i64
                        );
                    }
                }
                Wait::Shortly => {
                    // Handle .incrementRefConcurrently
                    let pending_unref = this.take_pending_unref();
                    if pending_unref > 0 {
                        this.uws_loop().unref_count(pending_unref);
                    }

                    let now = bun_core::Timespec::now(bun_core::TimespecMockMode::ForceRealTime);
                    let timeout = deadline.duration(&now.min_ignore_epoch(deadline));
                    this.uws_loop().tick_with_timeout(Some(&timeout), now.ns());

                    if bun_core::Environment::ENABLE_LOGS {
                        bun_core::scoped_log!(
                            debugger,
                            "waited: {}ns",
                            (bun_core::time::nano_timestamp() - bun_core::start_time()) as i64
                        );
                    }

                    let elapsed =
                        bun_core::Timespec::now(bun_core::TimespecMockMode::ForceRealTime);
                    if elapsed.order(&deadline) != core::cmp::Ordering::Less {
                        dbg.poll_ref.unref(js_vm_ctx());
                        bun_core::scoped_log!(debugger, "Timed out waiting for the debugger");
                        break;
                    }
                }
                Wait::Off => break,
            }
        }
    }

    /// Blocks until the debugger thread has started its server.
    pub fn wait_for_thread_startup() {
        while FUTEX_ATOMIC.load(Ordering::Acquire) > 0 {
            bun_threading::Futex::wait_forever(&FUTEX_ATOMIC, 1);
        }
    }

    /// No frontend can ever connect to an `--inspect` server that could not bind its address.
    #[inline(never)]
    pub fn abandon_wait_if_not_listening() {
        bun_removable_features::removable_definition!(
            Inspector,
            Self::abandon_wait_if_not_listening
        );
        if BunDebugger__didFailToListen() {
            abandon_node_inspector_wait();
            debug_end();
        }
    }

    /// First-time debugger setup: create the
    /// JSC inspector context, spawn the debugger VM thread, and arm the
    /// keep-alive on the parent loop.
    pub fn create(
        &self,
        vm: &VirtualMachine,
        global_object: &JSGlobalObject,
    ) -> crate::CrateResult<()> {
        bun_removable_features::call_removable!(
            Inspector,
            Abort,
            Debugger::create_debugger,
            self,
            vm,
            global_object,
            None
        )
    }

    #[inline(never)]
    fn create_debugger(
        &self,
        vm: &VirtualMachine,
        global_object: &JSGlobalObject,
        worker_url: Option<Vec<u8>>,
    ) -> crate::CrateResult<()> {
        bun_core::scoped_log!(debugger, "create");
        jsc::mark_binding();
        if vm.has_started_debugger.replace(true) {
            return Ok(());
        }
        // `#[unsafe(no_mangle)]` already prevents the linker from stripping
        // the exported `Bun__*Agent*` symbols, so no explicit keep-alive
        // references are needed.

        self.script_execution_context_id
            .set(Bun__createJSDebugger(global_object));

        // Ahead of the server: a client may ask as soon as it listens.
        let ctx_id = self.script_execution_context_id.get();
        if self.wait_for_connection.get() != Wait::Off {
            WAITING_FOR_DEBUGGER.lock().push(ctx_id);
            if self.set_breakpoint_on_first_line {
                BREAKING_ON_START.lock().push(ctx_id);
            }
        }
        let clear_on_error = scopeguard::guard(ctx_id, clear_waiting_context);

        let path_or_port =
            (worker_url.map(Cow::Owned)).or_else(|| self.path_or_port.map(Cow::Borrowed));
        let mut has_thread = HAS_DEBUGGER_THREAD.lock();
        if *has_thread {
            Debugger::wait_for_thread_startup();
            let url = StringView::borrow_utf8(path_or_port.as_deref().unwrap_or_default());
            BunDebugger__serveOnDebuggerThread(self.script_execution_context_id.get(), &url);
        } else {
            // Everything the debugger thread needs from this VM, copied here;
            // it reaches back only through the (uncounted) handle to wake us.
            // That includes the environment: the debugger VM builds its
            // `process.env` from this copy, not from this thread's loader.
            let env_map = vm.env_loader().map.clone_with_allocator()?;
            let cli_args = Arc::clone(vm.transpiler.get().options.cli_args());
            let init = DebuggerThreadInit {
                debuggee: vm.handle(),
                ctx_id: self.script_execution_context_id.get(),
                mode: self.mode,
                protocol: self.protocol,
                from_env: self.from_environment_variable,
                path_or_port,
            };
            // Rust's `std::thread` default stack (2 MiB) is too small to run
            // a full `VirtualMachine::init` + JS module load on this thread,
            // so use 16 MiB.
            FUTEX_ATOMIC.store(1, Ordering::Relaxed);
            std::thread::Builder::new()
                .name("Debugger".to_string())
                .stack_size(16 * 1024 * 1024)
                .spawn(move || {
                    bun_ast::Log::default().with_static(|log| {
                        Debugger::start_js_debugger_thread(log, env_map, cli_args, init)
                    })
                })
                .map_err(|_| {
                    FUTEX_ATOMIC.store(0, Ordering::Relaxed);
                    crate::CrateError::ThreadSpawnFailed
                })?;
            // The `JoinHandle` is dropped here, detaching the thread.
            *has_thread = true;
        }
        drop(has_thread);
        scopeguard::ScopeGuard::into_inner(clear_on_error);

        if self.wait_for_connection.get() != Wait::Off {
            self.poll_ref.ref_(js_vm_ctx());
            self.must_block_until_connected.set(true);
        }
        Ok(())
    }

    /// Debugger-thread entry: build a second `VirtualMachine` on the
    /// debuggee's copied environment, hold the API lock, and run
    /// [`Debugger::start`] inside it.
    ///
    /// The VM only evaluates built-in modules, so `env_map` is the whole of
    /// its environment setup: `Transpiler::configure_defines` is not run here.
    /// It would reload the `.env` files and JSON-parse `NODE_ENV`, and its
    /// failure (say a stray `\r` in `NODE_ENV`) would abort the debuggee.
    fn start_js_debugger_thread(
        log: &'static bun_ast::Log,
        env_map: bun_dotenv::Map,
        cli_args: Arc<TransformOptions>,
        init: DebuggerThreadInit,
    ) -> ! {
        // This thread serves the inspector up to (and during) `process.exit()`,
        // so it's never joined and its VM is never torn down.
        bun_core::asan::disable_leak_checks_on_current_thread();
        bun_core::Output::Source::configure_named_thread(bun_core::zstr!("Debugger"));
        bun_core::scoped_log!(debugger, "startJSDebuggerThread");
        jsc::mark_binding();
        IS_DEBUGGER_THREAD.set(true);
        bun_sys::permission::exempt_this_thread();

        let mut env_loader = bun_dotenv::Loader::init_with_map(env_map);
        let options = crate::virtual_machine::InitOptions {
            cli_args: Some(cli_args),
            env_loader: Some(core::ptr::NonNull::from(&mut env_loader)),
            thread: crate::virtual_machine::VmThread::Auxiliary,
            ..Default::default()
        };
        let vm = VirtualMachine::init(log, options)
            .unwrap_or_else(|_| panic!("Failed to create Debugger VM"));

        vm.run_with_api_lock(|| Debugger::start(init))
    }

    /// Runs under the API lock on the debugger thread. Publishes the
    /// inspector URL(s), wakes the futex the debuggee VM is blocked on, then
    /// spins this thread's event loop forever.
    fn start(init: DebuggerThreadInit) -> ! {
        jsc::mark_binding();

        let this: &VirtualMachine = VirtualMachine::get();
        let global: &JSGlobalObject = this.global();
        let DebuggerThreadInit {
            debuggee,
            ctx_id,
            mode,
            protocol,
            from_env,
            path_or_port,
        } = init;

        if !from_env.is_empty() {
            let url = StringView::borrow_utf8(from_env);
            let _scope = this.enter_event_loop_scope();
            Bun__startJSDebuggerThread(
                global,
                ctx_id,
                &url,
                1,
                mode == Mode::Connect,
                false,
                false,
            );
        }

        if let Some(path_or_port) = path_or_port {
            let url = StringView::borrow_utf8(&path_or_port);
            let _scope = this.enter_event_loop_scope();
            let enable_node_cdp = protocol != Protocol::NodeInspector && mode != Mode::Connect;
            Bun__startJSDebuggerThread(
                global,
                ctx_id,
                &url,
                0,
                mode == Mode::Connect,
                protocol == Protocol::NodeInspector,
                enable_node_cdp,
            );
        }

        let _ = this.global().handle_rejected_promises();

        if !this.log.msgs.is_empty() {
            let _ = this.log.print(bun_core::Output::error_writer());
            bun_core::pretty_errorln!("\n");
            bun_core::Output::flush();
        }

        bun_core::scoped_log!(debugger, "wake");
        FUTEX_ATOMIC.store(0, Ordering::Release);
        bun_threading::Futex::wake(&FUTEX_ATOMIC, 1);

        debuggee.wake();
        this.event_loop().tick();
        debuggee.wake();

        loop {
            while this.is_event_loop_alive() {
                this.tick();
                this.event_loop().auto_tick_active();
            }
            this.event_loop().tick_possibly_forever();
        }
    }
}

/// `inspector.open()` from `node:inspector` — start the debugger thread and
/// its WebSocket server at runtime, speaking the V8 Chrome DevTools Protocol.
/// Returns false when an inspector is already configured (CLI `--inspect`,
/// `BUN_INSPECT`, or a previous `inspector.open()`), when called on neither the
/// main thread nor a Worker's, or when the debugger thread could not be started.
// HOST_EXPORT(Debugger__startNodeInspectorServer, c)
pub fn start_node_inspector_server(url: &mut BunString) -> bool {
    let this: &VirtualMachine = VirtualMachine::get();
    if this.worker_ref().is_some() {
        if this.debugger.get().is_none() {
            set_worker_debugger(this, Debugger::default());
        }
        let url = Some(url.to_owned_slice());
        let dbg = this.debugger.get();
        if dbg.is_none_or(|it| it.create_debugger(this, this.global(), url).is_err()) {
            return false;
        }
    } else {
        if !this.is_main_thread.get()
            || this.is_inspector_enabled()
            || this.has_started_debugger.get()
        {
            return false;
        }
        // The URL outlives the process: the debugger struct stores `'static` slices
        // (CLI-arena lifetimes), so leak the runtime-provided URL the same way.
        let url_bytes: &'static [u8] = Box::leak(url.to_owned_slice().into_boxed_slice());
        let dbg: &'static Debugger = Box::leak(Box::new(Debugger {
            path_or_port: Some(url_bytes),
            protocol: Protocol::NodeInspector,
            ..Default::default()
        }));
        this.debugger.set(Some(dbg));
        configure_transpiler_for_debugger(this);
        if dbg.create(this, this.global()).is_err() {
            this.debugger.set(None);
            return false;
        }
    }

    // Install Bun's controller before any yield can let a client
    // connectFrontend() to JSC's default one.
    Bun__ensureDebugger(this.global(), false);
    bun_analytics::features::debugger.fetch_add(1, Ordering::Relaxed);

    true
}

/// The mappings of a module that Bun transpiled, or an empty string. `source` gets the text they lead to.
// HOST_EXPORT(Debugger__loadedModuleMappings, c)
pub fn loaded_module_mappings(path: &BunString, source: &mut BunString) -> BunString {
    let this = VirtualMachine::get();
    let path = path.to_utf8();
    let Some(map) = (this.source_mappings.get(&path)).filter(|map| !map.is_external()) else {
        return BunString::EMPTY;
    };
    *source = match this.module_loader.eval_source.get() {
        Some(eval) if eval.path.text == path.slice() => BunString::clone_utf8(eval.contents()),
        _ => match bun_sys::File::read_from(bun_sys::Fd::cwd(), path.slice()) {
            Ok(contents) => BunString::clone_utf8(&contents),
            Err(_) => return BunString::EMPTY,
        },
    };
    BunString::clone_utf8(map.format_vlqs().to_string().as_bytes())
}

/// Frontends need positions that map back to the original source, so stop
/// minifying and caching transpiled output for code loaded from now on.
/// Left in place after inspector.close(): the debugger thread persists for
/// reopen, so modules loaded between close() and a later open() must still
/// have unminified positions.
fn configure_transpiler_for_debugger(vm: &VirtualMachine) {
    crate::runtime_transpiler_cache::IS_DISABLED.store(true, Ordering::Relaxed);
    vm.transpiler.configure(|transpiler| {
        let opts = &mut transpiler.options;
        opts.minify_identifiers = false;
        opts.minify_syntax = false;
        opts.minify_whitespace = false;
        opts.debugger = true;
    });
}

fn set_worker_debugger(vm: &VirtualMachine, dbg: Debugger) {
    let dbg = vm.worker_debugger.get_or_init(|| {
        Box::new(Debugger {
            protocol: Protocol::NodeInspector,
            ..dbg
        })
    });
    // SAFETY: the box is dropped with `vm`, the only way to this reference.
    vm.debugger
        .set(Some(unsafe { &*core::ptr::from_ref(&**dbg) }));
    configure_transpiler_for_debugger(vm);
}

/// `WorkerStart` in BunDebugger.cpp
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
#[expect(dead_code, reason = "C++ makes them")]
enum WorkerStart {
    Unobserved,
    Observed,
    Waits,
    WaitsAndBreaks,
}

/// Announces a `node:worker_threads` worker to the `NodeWorker` and `Target` domains, and blocks if it is to wait for a debugger.
pub(crate) fn worker_will_load_entry_point(
    vm: &VirtualMachine,
    worker: &crate::web_worker::WebWorker,
    path: &[u8],
) {
    // `call_removable!` would make every Worker keep the inspector under `--trim`.
    if !bun_removable_features::is_removed(bun_removable_features::Feature::Inspector) {
        announce_worker(vm, worker, path);
    }
}

#[inline(never)]
fn announce_worker(vm: &VirtualMachine, worker: &crate::web_worker::WebWorker, path: &[u8]) {
    use bun_core::WTFStringImplExt as _;
    bun_removable_features::removable_definition!(Inspector, announce_worker);
    let (ctx_id, options) = (worker.execution_context_id(), &worker.options);
    let wait_requested = options.exec_argv.iter().flatten().any(|word| {
        let word = word.to_utf8();
        let rest = (word.slice().strip_prefix(b"--inspect-brk"))
            .or_else(|| word.slice().strip_prefix(b"--inspect-wait"));
        matches!(rest, Some([] | [b'=', ..]))
    });
    let start = BunDebugger__workerStartMode(wait_requested);
    let (start, path) = match options.eval_mode {
        true => (start.min(WorkerStart::Waits), &b""[..]),
        false => (start, path),
    };
    let (waits, breaks) = (
        start >= WorkerStart::Waits,
        start == WorkerStart::WaitsAndBreaks,
    );
    if start != WorkerStart::Unobserved {
        let dbg = Debugger {
            script_execution_context_id: Cell::new(ctx_id),
            set_breakpoint_on_first_line: breaks,
            ..Default::default()
        };
        set_worker_debugger(vm, dbg);
    }
    if waits {
        WAITING_FOR_DEBUGGER.lock().push(ctx_id);
    }
    if breaks {
        BREAKING_ON_START.lock().push(ctx_id);
    }
    let name = options.name.as_deref();
    BunDebugger__willStartWorker(vm.global(), &StringView::from_bytes(path), name, waits);
    if waits {
        clear_waiting_context(ctx_id);
    }
}

/// For the script of `node --eval`, which is not transpiled.
// HOST_EXPORT(Debugger__takeBreakpointOnFirstLine, c)
pub fn take_breakpoint_on_first_line() -> bool {
    let vm = VirtualMachine::get();
    !vm.is_in_preload.get()
        && (vm.debugger.get()).is_some_and(Debugger::take_breakpoint_on_first_line)
}

// HOST_EXPORT(Debugger__takePauseOnNextModule, c)
pub fn take_pause_on_next_module() -> bool {
    (VirtualMachine::get().debugger.get())
        .is_some_and(|dbg| dbg.pauses_on_next_module.swap(false, Ordering::SeqCst))
}

// HOST_EXPORT(Debugger__willWaitForDebugger, c)
pub fn will_wait_for_debugger(ctx_id: u32) {
    WAITING_FOR_DEBUGGER.lock().push(ctx_id);
    BunDebugger__notifyWaitingForDebugger(ctx_id);
}

/// No frontend can end the wait of `--inspect-wait` anymore.
// HOST_EXPORT(Debugger__abandonNodeInspectorWait, c)
pub fn abandon_node_inspector_wait() {
    let Some(dbg) = VirtualMachine::get().debugger.get() else {
        return;
    };
    if dbg.wait_for_connection.get() != Wait::Off {
        dbg.wait_for_connection.set(Wait::Off);
        dbg.must_block_until_connected.set(false);
        dbg.poll_ref.unref(js_vm_ctx());
    }
    clear_waiting_context(dbg.script_execution_context_id.get());
}

// HOST_EXPORT(Debugger__didWaitForDebugger, c)
pub fn clear_waiting_context(ctx_id: u32) {
    for contexts in [&WAITING_FOR_DEBUGGER, &BREAKING_ON_START] {
        contexts.lock().retain(|&waiting| waiting != ctx_id);
    }
}

// HOST_EXPORT(Debugger__isWaitingForDebugger, c)
pub fn is_waiting_for_debugger(ctx_id: u32) -> bool {
    WAITING_FOR_DEBUGGER.lock().contains(&ctx_id)
}

// HOST_EXPORT(Debugger__willBreakOnStart, c)
pub fn will_break_on_start(ctx_id: u32) -> bool {
    BREAKING_ON_START.lock().contains(&ctx_id)
}

/// Node's exit handshake: CDP frontends that are attached get to finish before the process exits.
pub fn wait_for_debugger_to_disconnect(vm: &VirtualMachine) {
    bun_removable_features::call_removable!(Inspector, ReturnDefault, wait_for_frontends, vm);
}

#[inline(never)]
fn wait_for_frontends(vm: &VirtualMachine) {
    if vm.worker_ref().is_some() {
        BunDebugger__waitForDebuggerToDisconnect(vm.global());
        return;
    }
    let Some(dbg) = vm.debugger.get() else {
        return;
    };
    if dbg.debug_ended.get() || dbg.has_waited_for_disconnect.replace(true) {
        return;
    }
    if dbg.script_execution_context_id.get() != 0 {
        BunDebugger__waitForDebuggerToDisconnect(vm.global());
    }
}

// HOST_EXPORT(Debugger__clearDebugEnded, c)
pub fn clear_debug_ended() {
    if let Some(dbg) = VirtualMachine::get().debugger.get() {
        dbg.debug_ended.set(false);
    }
}

// HOST_EXPORT(Debugger__debugEnd, c)
pub fn debug_end() {
    if let Some(dbg) = VirtualMachine::get().debugger.get() {
        dbg.debug_ended.set(true);
    }
}

/// `process.binding('inspector').isEnabled()`
// HOST_EXPORT(Debugger__isEnabled, c)
pub fn is_enabled() -> bool {
    (VirtualMachine::get().debugger.get()).is_some_and(|dbg| !dbg.debug_ended.get())
}

// HOST_EXPORT(Debugger__didConnect, c)
pub fn did_connect() {
    let this = VirtualMachine::get();
    let Some(dbg) = this.debugger.get() else {
        return;
    };
    if dbg.wait_for_connection.get() != Wait::Off {
        dbg.wait_for_connection.set(Wait::Off);
        dbg.poll_ref.unref(js_vm_ctx());
        this.event_loop().wakeup();
    }
    clear_waiting_context(dbg.script_execution_context_id.get());
}

// ──────────────────────────────────────────────────────────────────────────
// AsyncTaskTracker — stable surface (used by pool jobs / event_loop).
// ──────────────────────────────────────────────────────────────────────────

#[derive(Debug, Default, Copy, Clone)]
pub struct AsyncTaskTracker {
    id: u64,
}

impl AsyncTaskTracker {
    pub fn init(vm: &VirtualMachine) -> AsyncTaskTracker {
        AsyncTaskTracker {
            id: vm.next_async_task_id(),
        }
    }

    pub fn did_schedule(self, global_object: &JSGlobalObject) {
        if self.id == 0 {
            return;
        }
        did_schedule_async_call(global_object, AsyncCallType::EventListener, self.id, true);
    }

    pub fn did_cancel(self, global_object: &JSGlobalObject) {
        if self.id == 0 {
            return;
        }
        did_cancel_async_call(global_object, AsyncCallType::EventListener, self.id);
    }

    pub fn will_dispatch(self, global_object: &JSGlobalObject) {
        if self.id == 0 {
            return;
        }
        will_dispatch_async_call(global_object, AsyncCallType::EventListener, self.id);
    }

    pub fn did_dispatch(self, global_object: &JSGlobalObject) {
        if self.id == 0 {
            return;
        }
        did_dispatch_async_call(global_object, AsyncCallType::EventListener, self.id);
    }

    /// RAII pair for `will_dispatch` / `did_dispatch`. Calls `will_dispatch`
    /// now and `did_dispatch` when the returned guard is dropped.
    #[must_use]
    pub fn dispatch(self, global_object: &JSGlobalObject) -> DispatchScope<'_> {
        self.will_dispatch(global_object);
        DispatchScope {
            tracker: self,
            global_object,
        }
    }
}

/// Drop guard returned by [`AsyncTaskTracker::dispatch`].
pub struct DispatchScope<'a> {
    tracker: AsyncTaskTracker,
    global_object: &'a JSGlobalObject,
}

impl Drop for DispatchScope<'_> {
    fn drop(&mut self) {
        self.tracker.did_dispatch(self.global_object);
    }
}

#[repr(u8)]
#[derive(Copy, Clone, Eq, PartialEq)]
pub enum AsyncCallType {
    DOMTimer = 1,
    EventListener = 2,
    PostMessage = 3,
    RequestAnimationFrame = 4,
    Microtask = 5,
}

// SAFETY (safe fn): `JSGlobalObject` is an opaque `UnsafeCell`-backed handle
// (`&` is ABI-identical to non-null `*const`); remaining args are by-value
// scalars / `#[repr(u8)]` enums.
unsafe extern "C" {
    safe fn Debugger__didScheduleAsyncCall(
        global: &JSGlobalObject,
        call: AsyncCallType,
        id: u64,
        single_shot: bool,
    );
    safe fn Debugger__didCancelAsyncCall(global: &JSGlobalObject, call: AsyncCallType, id: u64);
    safe fn Debugger__didDispatchAsyncCall(global: &JSGlobalObject, call: AsyncCallType, id: u64);
    safe fn Debugger__willDispatchAsyncCall(global: &JSGlobalObject, call: AsyncCallType, id: u64);
}

pub fn did_schedule_async_call(
    global_object: &JSGlobalObject,
    call: AsyncCallType,
    id: u64,
    single_shot: bool,
) {
    jsc::mark_binding();
    Debugger__didScheduleAsyncCall(global_object, call, id, single_shot);
}
pub fn did_cancel_async_call(global_object: &JSGlobalObject, call: AsyncCallType, id: u64) {
    jsc::mark_binding();
    Debugger__didCancelAsyncCall(global_object, call, id);
}
pub fn did_dispatch_async_call(global_object: &JSGlobalObject, call: AsyncCallType, id: u64) {
    jsc::mark_binding();
    Debugger__didDispatchAsyncCall(global_object, call, id);
}
pub fn will_dispatch_async_call(global_object: &JSGlobalObject, call: AsyncCallType, id: u64) {
    jsc::mark_binding();
    Debugger__willDispatchAsyncCall(global_object, call, id);
}

// ─── TestReporterAgent ────────────────────────────────────────────────────

#[derive(Default)]
pub struct TestReporterAgent {
    handle: Cell<*const TestReporterHandle>,
    /// Shared `describe`/`test` ID counter for both the live
    /// (`ScopeFunctions::call`) and retroactive reporting paths.
    next_test_id: Cell<i32>,
}

/// this enum is kept in sync with c++ InspectorTestReporterAgent.cpp `enum class BunTestStatus`
#[repr(u8)]
#[derive(Copy, Clone, Eq, PartialEq)]
pub enum TestStatus {
    Pass,
    Fail,
    Timeout,
    Skip,
    Todo,
    SkippedBecauseLabel,
}

#[repr(u8)]
#[derive(Copy, Clone, Eq, PartialEq)]
pub enum TestType {
    Test = 0,
    Describe = 1,
}

bun_opaque::opaque_handle! { pub struct TestReporterHandle; }

// SAFETY (safe fn): `TestReporterHandle` is an `opaque_handle!`
// ZST handle (`!Freeze` via `UnsafeCell`); `BunString` is a `#[repr(C)]`
// in/out-param the C++ side reads/consumes in-place. Remaining args are
// by-value scalars.
unsafe extern "C" {
    safe fn Bun__TestReporterAgentReportTestFound(
        agent: &TestReporterHandle,
        test_id: c_int,
        name: &BunString,
        item_type: TestType,
        parent_id: c_int,
    );
    safe fn Bun__TestReporterAgentReportTestFoundWithLocation(
        agent: &TestReporterHandle,
        test_id: c_int,
        name: &BunString,
        item_type: TestType,
        parent_id: c_int,
        source_url: &BunString,
        line: c_int,
    );
    safe fn Bun__TestReporterAgentReportTestStart(agent: &TestReporterHandle, test_id: c_int);
    safe fn Bun__TestReporterAgentReportTestEnd(
        agent: &TestReporterHandle,
        test_id: c_int,
        bun_test_status: TestStatus,
        elapsed: f64,
    );
}

impl TestReporterHandle {
    pub(crate) fn report_test_found(
        &self,
        test_id: i32,
        name: &BunString,
        item_type: TestType,
        parent_id: i32,
    ) {
        Bun__TestReporterAgentReportTestFound(self, test_id, name, item_type, parent_id);
    }

    pub fn report_test_found_with_location(
        &self,
        test_id: i32,
        name: &BunString,
        item_type: TestType,
        parent_id: i32,
        source_url: &BunString,
        line: i32,
    ) {
        Bun__TestReporterAgentReportTestFoundWithLocation(
            self, test_id, name, item_type, parent_id, source_url, line,
        );
    }

    pub(crate) fn report_test_start(&self, test_id: c_int) {
        Bun__TestReporterAgentReportTestStart(self, test_id);
    }

    pub(crate) fn report_test_end(
        &self,
        test_id: c_int,
        bun_test_status: TestStatus,
        elapsed: f64,
    ) {
        Bun__TestReporterAgentReportTestEnd(self, test_id, bun_test_status, elapsed);
    }
}

// HOST_EXPORT(Bun__TestReporterAgentEnable, c)
/// SAFETY: `agent` lives until `test_reporter_agent_disable` is called.
pub unsafe fn test_reporter_agent_enable(agent: &TestReporterHandle) {
    if let Some(dbg) = VirtualMachine::get().debugger.get() {
        bun_core::scoped_log!(TestReporterAgent, "enable");
        dbg.test_reporter_agent.handle.set(agent);

        // Retroactively report any tests that were already discovered before
        // the debugger connected.
        //
        // LAYERING: `retroactivelyReportDiscoveredTests` reaches into
        // the test runner (`bun_test.DescribeScope`), which lives in `bun_runtime::test_runner`
        // — a forward-dep cycle. Dispatched through [`RuntimeHooks`].
        let report = runtime_hooks().retroactively_report_discovered_tests;
        (dbg.test_reporter_agent.next_test_id).update(|next_test_id| report(agent, next_test_id));
    }
}

// HOST_EXPORT(Bun__TestReporterAgentDisable, c)
pub fn test_reporter_agent_disable(_agent: *mut TestReporterHandle) {
    if let Some(dbg) = VirtualMachine::get().debugger.get() {
        bun_core::scoped_log!(TestReporterAgent, "disable");
        dbg.test_reporter_agent.handle.set(core::ptr::null());
    }
}

impl TestReporterAgent {
    #[inline]
    fn handle(&self) -> Option<&TestReporterHandle> {
        // SAFETY: contract of `test_reporter_agent_enable`.
        unsafe { self.handle.get().as_ref() }
    }

    /// Returns the ID of the test, or `None` if the agent is disabled.
    ///
    /// The test's location is that of the caller of the host function that is running.
    pub fn report_test_found(
        &self,
        name: &[u8],
        item_type: TestType,
        parent_id: i32,
    ) -> Option<i32> {
        let handle = self.handle()?;
        bun_core::scoped_log!(TestReporterAgent, "reportTestFound");
        let test_id = self.next_test_id.get() + 1;
        self.next_test_id.set(test_id);
        let name = StringView::from_bytes(name);
        handle.report_test_found(test_id, &name, item_type, parent_id);
        Some(test_id)
    }

    pub fn report_test_start(&self, test_id: i32) {
        if let Some(handle) = self.handle() {
            bun_core::scoped_log!(TestReporterAgent, "reportTestStart");
            handle.report_test_start(test_id);
        }
    }

    pub fn report_test_end(&self, test_id: i32, bun_test_status: TestStatus, elapsed: f64) {
        if let Some(handle) = self.handle() {
            bun_core::scoped_log!(TestReporterAgent, "reportTestEnd");
            handle.report_test_end(test_id, bun_test_status, elapsed);
        }
    }
}

// ─── LifecycleAgent ───────────────────────────────────────────────────────

#[derive(Default)]
pub struct LifecycleAgent {
    handle: Cell<*const LifecycleHandle>,
}

bun_opaque::opaque_handle! { pub struct LifecycleHandle; }

// SAFETY (safe fn): `LifecycleHandle` is an opaque ZST handle (`!Freeze`
// via `UnsafeCell`); `ZigException` is a `#[repr(C)]` out-param the C++ side
// reads/fills in-place.
unsafe extern "C" {
    safe fn Bun__LifecycleAgentReportError(
        agent: &LifecycleHandle,
        exception: &mut ZigException<'_>,
    );
}

impl LifecycleHandle {
    pub(crate) fn report_error(&self, exception: &mut ZigException<'_>) {
        bun_removable_features::call_removable!(
            Inspector,
            ReturnDefault,
            LifecycleHandle::report_error_to_agent,
            self,
            exception
        )
    }

    #[inline(never)]
    fn report_error_to_agent(&self, exception: &mut ZigException<'_>) {
        bun_core::scoped_log!(LifecycleAgent, "reportError");
        Bun__LifecycleAgentReportError(self, exception)
    }
}

// HOST_EXPORT(Bun__LifecycleAgentEnable, c)
/// SAFETY: `agent` lives until `lifecycle_agent_disable` is called.
pub unsafe fn lifecycle_agent_enable(agent: &LifecycleHandle) {
    if let Some(dbg) = VirtualMachine::get().debugger.get() {
        bun_core::scoped_log!(LifecycleAgent, "enable");
        dbg.lifecycle_reporter_agent.handle.set(agent);
    }
}

// HOST_EXPORT(Bun__LifecycleAgentDisable, c)
pub fn lifecycle_agent_disable(_agent: *mut LifecycleHandle) {
    if let Some(dbg) = VirtualMachine::get().debugger.get() {
        bun_core::scoped_log!(LifecycleAgent, "disable");
        dbg.lifecycle_reporter_agent.handle.set(core::ptr::null());
    }
}

impl LifecycleAgent {
    pub(crate) fn report_error(&self, exception: &mut ZigException<'_>) {
        // SAFETY: contract of `lifecycle_agent_enable`.
        if let Some(h) = unsafe { self.handle.get().as_ref() } {
            h.report_error(exception);
        }
    }
}
