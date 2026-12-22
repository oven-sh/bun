#![warn(unused_must_use)]

use core::cell::{Cell, RefCell};
use core::ffi::c_void;
use core::ptr::{self, NonNull};
use core::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use bun_alloc::Arena;
use bun_ast::ASTMemoryAllocator;
use bun_ast::Loader;
use bun_ast::runtime::TestRunRole;
use bun_ast::{ImportRecord, ImportRecordFlags};
use bun_bundler::analyze_transpiled_module;
use bun_bundler::options::ModuleType;
use bun_bundler::transpiler::{AlreadyBundled, ParseOptions, Transpiler};
use bun_collections::HiveArrayFallback;
use bun_core::{MutableString, String, strings};
use bun_event_loop::{ContextId, TaskTag, Taskable, task_tag};
use bun_io::JsKeepAlive;
use bun_js_printer::{self as js_printer, BufferPrinter, BufferWriter};
use bun_paths;
use bun_ptr::{BackRef, Unique};
use bun_resolve_builtins::{Alias as HardcodedAlias, Cfg as HardcodedAliasCfg};
use bun_resolver::fs as Fs;
use bun_resolver::node_fallbacks;
use bun_resolver::package_json::PackageJSON;
use bun_sys::{self, Dir, Fd, File, OpenDirOptions};
use bun_threading::work_pool::{Task as WorkPoolTask, WorkPool};
use bun_threading::{Guarded, Link, UnboundedQueue};
use bun_watcher::Watcher;

use crate::event_loop::{ConcurrentTaskItem as ConcurrentTask, EventLoop};
use crate::import_order::{Held, Import, ImportOrders};
use crate::resolved_source::{ModuleSystem, PrintedAst};
use crate::resolved_source_tag::ResolvedSourceTag;
use crate::runtime_transpiler_cache::{ModuleType as CacheModuleType, RuntimeTranspilerCache};
use crate::saved_source_map::SavedSourceMap;
use crate::strong::Optional as StrongOptional;
use crate::task::report_error_or_terminate;
use crate::virtual_machine::{RuntimeSourceMapHandler, VirtualMachine, process_fetch_log};
use crate::{
    ErrorableResolvedSource, JSGlobalObject, JSInternalPromise, JSValue, JsError, JsResult,
    ResolvedSource,
};

bun_core::declare_scope!(RuntimeTranspilerStore, hidden);

// ──────────────────────────────────────────────────────────────────────────
// Debug source dumping (debug-only helpers; no-ops in release)
// ──────────────────────────────────────────────────────────────────────────

fn dump_source(maps: &SavedSourceMap, specifier: &[u8], printer: &BufferPrinter) {
    dump_source_string(maps, specifier, printer.ctx.get_written());
}

fn dump_source_string(maps: &SavedSourceMap, specifier: &[u8], written: &[u8]) {
    if let Err(e) = dump_source_string_failiable(maps, specifier, written) {
        bun_core::debug_warn!("Failed to dump source string: {}", e.name());
    }
}

// PORTING.md §Global mutable state: lazily-opened debug-dump dir, guarded by a
// mutex. `Guarded` fuses the lock and the payload so the per-access body is
// safe code (replaces the prior split `Mutex` + `RacyCell` pair).
static BUN_DEBUG_HOLDER: Guarded<Option<Dir>> = Guarded::new(None);

fn dump_source_string_failiable(
    maps: &SavedSourceMap,
    specifier: &[u8],
    written: &[u8],
) -> crate::CrateResult<()> {
    if !cfg!(debug_assertions) {
        return Ok(());
    }
    if bun_core::env_var::feature_flag::BUN_DEBUG_NO_DUMP
        .get()
        .unwrap_or(false)
    {
        return Ok(());
    }

    let mut holder = BUN_DEBUG_HOLDER.lock();

    if holder.is_none() {
        let temp: &[u8] = if cfg!(windows) {
            Fs::RealFS::platform_temp_dir()
        } else if bun_core::env::IS_ANDROID {
            b"/data/local/tmp"
        } else {
            b"/tmp"
        };
        let dump_dir = bun_paths::Path::from_parts(&[temp, b"bun-debug-src"]);
        *holder = Some(Dir::cwd().make_open_path(&dump_dir, OpenDirOptions::default())?);
    }
    // `Dir` is `!Copy`; the singleton stays owned by `BUN_DEBUG_HOLDER` for
    // process lifetime — borrow it for the duration of this dump.
    let dir = holder.as_ref().expect("just initialized above");

    if let Some(dir_path) = bun_paths::dirname(specifier) {
        let below_root: &[u8] = match &dir_path[bun_paths::root(dir_path).len()..] {
            b"" => b".",
            below_root => below_root,
        };
        let parent = dir.make_open_path(below_root, OpenDirOptions::default())?;

        let base = bun_paths::basename(specifier);
        let mut path = bun_paths::Path::from(base);
        if let Err(e) = File::write_file(parent.fd, &path, written) {
            bun_core::debug_warn!(
                "Failed to dump source string: writeFile {}",
                crate::CrateError::from(e).name()
            );
            return Ok(());
        }

        if let Some(mappings) = maps.get(specifier) {
            // `defer mappings.deref()` → Arc::drop.
            path.extend_from_slice(b".map");
            let file = parent.create_file_z(
                &path,
                bun_sys::CreateFlags {
                    truncate: true,
                    read: false,
                },
            )?;

            // `parent.readFileAlloc(allocator, specifier, maxInt) catch ""`
            let source_file = File::read_from(parent.fd, specifier).unwrap_or_default();

            use core::fmt::Write as _;
            let mut out = std::string::String::new();
            // Note: closures can't unify input/output lifetimes for the
            // `JSONFormatterUTF8<'_>` borrow — local fn item works.
            fn json(s: &[u8]) -> bun_core::fmt::JSONFormatterUTF8<'_> {
                bun_core::fmt::format_json_string_utf8(
                    s,
                    bun_core::fmt::JSONFormatterUTF8Options::default(),
                )
            }
            // Building the whole document in memory then `write_all` is
            // fine for this debug-only dump.
            write!(
                out,
                "{{\n  \"version\": 3,\n  \"file\": {},\n  \"sourceRoot\": \"\",\n  \"sources\": [{}],\n  \"sourcesContent\": [{}],\n  \"names\": [],\n  \"mappings\": \"{}\"\n}}",
                json(base),
                json(specifier),
                json(&source_file),
                mappings.format_vlqs(),
            )
            .map_err(|_| crate::CrateError::WriteError)?;
            file.write_all(out.as_bytes())?;
        }
    } else {
        let base = bun_paths::Path::from(bun_paths::basename(specifier));
        let _ = File::write_file(dir.fd, &base, written);
    }

    Ok(())
}

// `pub`: also consumed cross-crate by bun_runtime's ModuleLoader transpile path
// (runtime/jsc_hooks.rs). The one-shot AtomicBool
// must stay shared between that path and this store — whichever transpiles the
// main module first consumes it.
pub fn set_break_point_on_first_line() -> bool {
    static SET_BREAK_POINT: AtomicBool = AtomicBool::new(true);
    SET_BREAK_POINT.swap(false, Ordering::SeqCst)
}

// ──────────────────────────────────────────────────────────────────────────
// RuntimeTranspilerStore
// ──────────────────────────────────────────────────────────────────────────

pub struct RuntimeTranspilerStore {
    pub(crate) generation_number: AtomicU32,
    /// Boxed: 22 KB that `VirtualMachine::init` would otherwise copy.
    pub(crate) store: Box<TranspilerJobStore>,
    pub enabled: Cell<bool>,
    pub(crate) queue: Queue,
    /// JS thread only.
    pub jobs_scheduled: Cell<u64>,
    pub jobs_completed: Cell<u64>,
    /// JS thread only.
    import_orders: RefCell<ImportOrders>,
    /// For each fetch that has begun, the module with the `import` statement that its job is for. A plugin may begin another one.
    importers: RefCell<Vec<Option<String>>>,
}

pub type Queue = UnboundedQueue<Unique<TranspilerJob>>;

impl Default for RuntimeTranspilerStore {
    fn default() -> Self {
        Self {
            generation_number: AtomicU32::new(0),
            store: TranspilerJobStore::new_boxed(),
            enabled: Cell::new(true),
            queue: Queue::new(),
            jobs_scheduled: Cell::new(0),
            jobs_completed: Cell::new(0),
            import_orders: RefCell::default(),
            importers: RefCell::default(),
        }
    }
}

impl RuntimeTranspilerStore {
    fn take_importer(&self) -> Option<String> {
        self.importers.borrow_mut().last_mut()?.take()
    }
}

impl Taskable for RuntimeTranspilerStore {
    const TAG: TaskTag = task_tag::RuntimeTranspilerStore;
    /// The "drain my finished jobs" ping owns nothing.
    type Payload = ();
    /// The jobs are released by `release_queued_jobs_for_teardown`.
    fn release_unrun((): ()) {}
    /// A ping to the VM's own store.
    fn context((): &()) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl RuntimeTranspilerStore {
    pub(crate) fn init() -> RuntimeTranspilerStore {
        // The HiveArrayFallback uses the global mimalloc
        // (PORTING.md §Allocators).
        Self::default()
    }

    /// VM teardown (JS thread, heap alive, script forbidden; called on every
    /// turn of the wait): jobs already handed back whose completion will not
    /// run release their source, log and module promise here instead.
    pub fn release_queued_jobs_for_teardown(&self) {
        for job in self.queue.pop_batch() {
            self.put(job);
        }
        while let Some(held) = self.take_any_held() {
            if let Held::Job(job) = held {
                self.put(job);
            }
        }
    }

    fn put(&self, job: Unique<TranspilerJob>) {
        // SAFETY: only `transpile` makes a job, in the store of this thread's only VM.
        unsafe { self.store.put(job.into_raw()) };
    }

    fn take_any_held(&self) -> Option<Held> {
        self.import_orders.borrow_mut().take_any()
    }

    fn take_next_held(&self) -> Option<(ContextId, Held)> {
        self.import_orders.borrow_mut().take_next()
    }

    fn admit(&self, job: Unique<TranspilerJob>) -> Option<Unique<TranspilerJob>> {
        self.import_orders.borrow_mut().admit(job)
    }

    /// `first` and the files that come next in `graph` run one right behind the other, as they do where the loader has the text of each at once.
    fn hand_files_to_loader(
        &self,
        graph: ContextId,
        first: HeldCommonJSFile,
        global: &JSGlobalObject,
    ) -> JsResult<()> {
        let mut file = first;
        loop {
            file.hand_to_loader(global)?;
            let next = self.import_orders.borrow_mut().take_next_file(graph);
            let Some(next) = next else {
                return Ok(());
            };
            file = next;
        }
    }

    /// The imports that are kept track of to have CommonJS files run in order.
    pub(crate) fn tracked_import_count(&self) -> usize {
        self.import_orders.borrow().count()
    }

    fn finish_fetched(&self) {
        self.import_orders.borrow_mut().finish_fetched();
    }

    /// Has `run_from_js_thread` called once the microtasks have run.
    fn post_run(vm: &VirtualMachine) {
        (vm.ticket()).post(ConcurrentTask::create::<RuntimeTranspilerStore>(()));
    }

    fn has_held(&self) -> bool {
        self.import_orders.borrow().has_held()
    }

    fn may_go_on(&self) -> bool {
        self.import_orders.borrow().may_go_on()
    }

    /// Fulfil every completed job's module promise. This drain is a dispatcher:
    /// each fulfilment is a JS entry of its own, so what one leaves pending is
    /// folded here and the drain goes on; the VM's termination ends it, with
    /// the rest of the batch back on the queue (each still has its own posted
    /// task, or the teardown release, to pick it up).
    pub fn run_from_js_thread(
        &self,
        event_loop: &EventLoop,
        global: &JSGlobalObject,
        vm: &VirtualMachine,
    ) {
        let mut jobs = self.queue.pop_batch();
        let jsc_vm = vm.jsc_vm();
        self.finish_fetched();
        loop {
            let Some((graph, next)) = self.take_next_held().or_else(|| {
                let job = jobs.next()?;
                Some((job.import.graph(), Held::Job(job)))
            }) else {
                break;
            };
            let fulfilled = match next {
                Held::File(file) => self.hand_files_to_loader(graph, file, global),
                Held::Job(job) => {
                    let Some(job) = self.admit(job) else {
                        continue;
                    };
                    self.jobs_completed.update(|n| n + 1);
                    job.run_from_js_thread(vm)
                }
            };
            // if there are more, we need to drain the microtasks from the previous run. The last module asks for what it imports in them.
            let drain = || event_loop.drain_microtasks_with_global(global, jsc_vm);
            let has_more = || jobs.len() > 0 || self.has_held() || self.may_go_on();
            if fulfilled.is_err_and(|err| report_error_or_terminate(global, err).is_err())
                || (has_more() && drain().is_err())
            {
                return jobs.for_each(|job| _ = self.queue.push(job));
            }
            if jobs.len() > 0 || self.has_held() {
                self.finish_fetched();
            }
        }
        self.import_orders.borrow_mut().forget_finished();
        // immediately after this is called, the microtasks will be drained again.
    }

    pub fn transpile(
        &self,
        vm: &VirtualMachine,
        global_object: &JSGlobalObject,
        input_specifier: String,
        path: &Fs::Path<'_>,
        referrer: String,
        loader: Loader,
        package_json: Option<&PackageJSON>,
        // `Transpiler::find_aot_package_config` of `path`.
        aot_package_config: Option<std::sync::Arc<bun_resolver::tsconfig_json::TSConfigJSON>>,
        // A copy of the resolver's `extra_cjs_extensions`.
        extra_cjs_extensions: Box<[Box<[u8]>]>,
        module_loader: JSValue,
    ) -> *mut c_void {
        // The job reads it on another thread, which must not be the one to make it.
        let _ = vm.transpiler.get();

        let is_counted_load = vm.use_isolation_source_provider_cache()
            && (vm.module_loader.source_files).will_load_on_thread(&input_specifier.to_utf8());
        let importer = self.take_importer();
        let graph = if module_loader.is_empty() {
            ContextId::NONE
        } else {
            ContextId::from_raw(Bun__contextOfModuleLoader(global_object, module_loader))
        };
        let import =
            (self.import_orders.borrow_mut()).add(graph, input_specifier.clone(), importer);
        let path_text = Box::<[u8]>::from(path.text);
        let promise = JSInternalPromise::create(global_object);

        // NOTE: DirInfo should already be cached since module loading happens
        // after module resolution, so this should be cheap
        let mut resolved_source = ResolvedSource::default();
        if let Some(pkg) = package_json {
            match pkg.module_type {
                ModuleType::Cjs => {
                    resolved_source.tag = ResolvedSourceTag::PackageJsonTypeCommonjs;
                    resolved_source.is_commonjs_module = true;
                }
                ModuleType::Esm => resolved_source.tag = ResolvedSourceTag::PackageJsonTypeModule,
                ModuleType::Unknown => {}
            }
        }

        // Build the job by value and `get_init` it into the hive — the `Box`
        // alloc, `JSInternalPromise::create`, and `StrongOptional::create`
        // above all happen *before* the slot is claimed, so an OOM/throw on
        // that path no longer leaves a claimed-but-uninit `TranspilerJob` (which
        // carries `Log`/`String`/`StrongOptional` drop glue) for the next
        // `put()` to drop.
        let job: *mut TranspilerJob = self
            .store
            .get_init(TranspilerJob {
                non_threadsafe_input_specifier: input_specifier,
                path_text,
                global_this: BackRef::new(global_object),
                non_threadsafe_referrer: referrer,
                vm,
                ticket: None,
                log: bun_ast::Log::init(),
                loader,
                aot_package_config,
                extra_cjs_extensions,
                promise: StrongOptional::create(promise.to_js(), global_object),
                module_loader: if module_loader.is_empty() {
                    StrongOptional::empty()
                } else {
                    StrongOptional::create(module_loader, global_object)
                },
                _keep_alive: JsKeepAlive::active(),
                import,
                is_counted_load,
                resolved_source,
                generation_number: self.generation_number.load(Ordering::SeqCst),
                parse_error: None,
                work_task: WorkPoolTask {
                    node: Default::default(),
                    callback: TranspilerJob::run_from_worker_thread,
                },
                next: Link::new(),
            })
            .as_ptr();
        if cfg!(debug_assertions) {
            bun_core::scoped_log!(
                RuntimeTranspilerStore,
                "transpile({}, {}, async)",
                bstr::BStr::new(path.text),
                <&'static str>::from(loader)
            );
        }
        self.jobs_scheduled.update(|n| n + 1);
        // SAFETY: a new slot, which stays until `put`. The VM waits for the ticket before it frees the store.
        unsafe { Unique::from_raw(job) }.schedule(vm);
        promise.as_mut_ptr().cast::<c_void>()
    }
}

// ──────────────────────────────────────────────────────────────────────────
// TranspilerJob
// ──────────────────────────────────────────────────────────────────────────

const TRANSPILER_JOB_HIVE_CAP: usize = 64;

pub(crate) type TranspilerJobStore = HiveArrayFallback<TranspilerJob, TRANSPILER_JOB_HIVE_CAP>;

pub struct TranspilerJob {
    pub(crate) path_text: Box<[u8]>,
    pub(crate) non_threadsafe_input_specifier: bun_core::String,
    pub(crate) non_threadsafe_referrer: bun_core::String,
    pub(crate) loader: Loader,
    /// `Transpiler::find_aot_package_config`, asked on the JS thread.
    pub(crate) aot_package_config:
        Option<std::sync::Arc<bun_resolver::tsconfig_json::TSConfigJSON>>,
    /// The resolver's list, copied on the JS thread: that thread frees its own when `Module._extensions` changes.
    pub(crate) extra_cjs_extensions: Box<[Box<[u8]>]>,
    pub(crate) promise: StrongOptional,
    /// The `JSModuleLoader` that is fetching, when it is not the global object's (a
    /// `Bun.ModuleGraph`'s): handed back with the result. Empty otherwise.
    pub(crate) module_loader: StrongOptional,
    // Note: struct is stored in a HiveArray and crosses to a worker thread;
    // raw pointers/BackRefs are used (BACKREF — VM owns the
    // store and outlives every job).
    pub(crate) vm: *const VirtualMachine,
    /// Held from `schedule` until the pool thread has dispatched the job back:
    /// the job's own slot, the transpiler it copies and the store queue it
    /// pushes to are all VM-owned, and the VM's teardown waits for the ticket.
    pub(crate) ticket: Option<crate::Ticket>,
    pub global_this: BackRef<JSGlobalObject>,
    _keep_alive: JsKeepAlive,
    pub(crate) import: Import,
    /// See `SourceFiles::will_load_on_thread`.
    is_counted_load: bool,
    pub(crate) generation_number: u32,
    pub(crate) log: bun_ast::Log,
    pub(crate) parse_error: Option<crate::CrateError>,
    /// Moved out by `run_from_js_thread`; dropped with the slot otherwise.
    pub(crate) resolved_source: ResolvedSource,
    work_task: WorkPoolTask,
    pub(crate) next: Link<TranspilerJob>,
}

bun_core::intrusive_field!(TranspilerJob, next: Link<Self>);

/// Per-worker output buffer. The printer is the **only** state
/// retained across `run()` calls — its backing `Vec<u8>` is genuinely worth
/// reusing (capped at 512 K / 2 M below). The parse arena and AST memory
/// store, by contrast, are stack-local per call and bulk-freed on return; see
/// the RSS-regression note in `run()`.
//
// Not `thread_local!`: its `LocalKey` wrapper showed up on the async-import hot path. The buffer is not freed at thread exit.
#[thread_local]
static SOURCE_CODE_PRINTER: Cell<Option<Box<BufferPrinter>>> = Cell::new(None);

/// `module_loader`: the `JSModuleLoader` that fetched, or empty for the global object's.
fn fulfill(
    global_this: &JSGlobalObject,
    promise: JSValue,
    module_loader: JSValue,
    result: Result<ResolvedSource, crate::CrateError>,
    specifier: &String,
    referrer: &String,
    log: &mut bun_ast::Log,
) -> JsResult<()> {
    crate::mark_binding();
    let mut errorable = match result {
        Ok(resolved_source) => ErrorableResolvedSource::ok(resolved_source),
        Err(crate::CrateError::JSError | crate::CrateError::Bundler(bun_bundler::Error::Js(_))) => {
            ErrorableResolvedSource::err(global_this.take_error(JsError::Thrown))
        }
        Err(e) => ErrorableResolvedSource::err(process_fetch_log(
            global_this,
            specifier,
            referrer,
            log,
            e,
        )),
    };
    bun_core::scoped_log!(RuntimeTranspilerStore, "fulfill: {}", specifier);

    crate::from_js_host_call_generic(global_this, || {
        Bun__onFulfillAsyncModule(
            global_this,
            promise,
            module_loader,
            &mut errorable,
            specifier,
            referrer,
        )
    })
}

// C++ takes the fields of `res` that it keeps by zeroing them. The caller drops the rest.
unsafe extern "C" {
    #[allow(improper_ctypes)]
    safe fn Bun__onFulfillAsyncModule(
        global_object: &JSGlobalObject,
        promise_value: JSValue,
        module_loader: JSValue,
        res: &mut ErrorableResolvedSource,
        specifier: &String,
        referrer: &String,
    );
    /// The context of the `Bun.ModuleGraph` that `module_loader` is the loader of.
    safe fn Bun__contextOfModuleLoader(
        global_object: &JSGlobalObject,
        module_loader: JSValue,
    ) -> u32;
}

/// ZigGlobalObject.cpp. The loader is about to fetch a module, for an `import` statement in `importer` if there is one.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__willFetch(vm: &VirtualMachine, importer: Option<&String>) {
    (vm.transpiler_store.importers.borrow_mut()).push(importer.cloned());
}

/// ZigGlobalObject.cpp. The fetch that began last is over, or goes on without the loader.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__didFetch(vm: &VirtualMachine) {
    vm.transpiler_store.importers.borrow_mut().pop();
}

/// ZigGlobalObject.cpp. An `import` statement in `importer` asks for the module `key`, which may be on its way already. `graph` is as in
/// `ImportOrders`, here and below.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__willImport(
    vm: &VirtualMachine,
    graph: ContextId,
    key: &String,
    importer: &String,
) {
    (vm.transpiler_store.import_orders.borrow_mut()).add_importer(graph, key, importer);
}

/// ZigGlobalObject.cpp. The loader has fetched the ES module `key`, without a job.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__didFetchImport(vm: &VirtualMachine, graph: ContextId, key: &String) {
    let store = &vm.transpiler_store;
    let Some(importer) = store.take_importer() else {
        return;
    };
    if (store.import_orders.borrow_mut()).add_fetched(graph, key.clone(), importer) {
        RuntimeTranspilerStore::post_run(vm);
    }
}

/// ModuleLoader.cpp. The loader has fetched the CommonJS file `key`, without a job. Whether it has to wait: `Bun__holdCommonJSFile` is next.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__waitsForOtherImports(
    vm: &VirtualMachine,
    graph: ContextId,
    key: &String,
) -> bool {
    let store = &vm.transpiler_store;
    if vm.runs_macros() {
        return false;
    }
    let Some(importer) = store.take_importer() else {
        return false;
    };
    (store.import_orders.borrow_mut()).add_file(graph, key.clone(), importer)
}

#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__holdCommonJSFile(vm: &VirtualMachine, file: NonNull<c_void>) {
    let file = HeldCommonJSFile {
        file,
        _keep_alive: JsKeepAlive::active(),
    };
    (vm.transpiler_store.import_orders.borrow_mut()).hold_file(file);
    RuntimeTranspilerStore::post_run(vm);
}

/// A CommonJS file that the module loader waits for. ModuleLoader.cpp has what it fetched.
pub(crate) struct HeldCommonJSFile {
    file: NonNull<c_void>,
    _keep_alive: JsKeepAlive,
}

impl HeldCommonJSFile {
    fn hand_to_loader(self, global: &JSGlobalObject) -> JsResult<()> {
        crate::from_js_host_call_generic(global, || {
            // SAFETY: `Bun__holdCommonJSFile` got it, and only `drop` frees it.
            unsafe { Bun__HeldCommonJSFile__handToLoader(self.file) }
        })
    }
}

impl Drop for HeldCommonJSFile {
    fn drop(&mut self) {
        // SAFETY: `Bun__holdCommonJSFile` got it.
        unsafe { Bun__HeldCommonJSFile__destroy(self.file) };
    }
}

unsafe extern "C" {
    fn Bun__HeldCommonJSFile__handToLoader(file: NonNull<c_void>);
    fn Bun__HeldCommonJSFile__destroy(file: NonNull<c_void>);
}

impl TranspilerJob {
    pub(crate) fn is_commonjs(&self) -> bool {
        self.parse_error.is_none() && self.resolved_source.is_commonjs_module
    }

    /// Pool thread: hand the slot back. `ticket` was moved out of `self`
    /// first — the JS thread may reuse the slot the moment it is queued.
    fn dispatch_to_main_thread(self: Unique<Self>, ticket: &crate::Ticket) {
        // SAFETY: the VM outlives the ticket. The job is not `Send`, but only the thread that made it pops.
        unsafe { &(*self.vm).transpiler_store.queue }.push(self);
        ticket.post(ConcurrentTask::create::<RuntimeTranspilerStore>(()));
    }

    fn run_from_js_thread(mut self: Unique<Self>, vm: &VirtualMachine) -> JsResult<()> {
        let promise = self.promise.swap();
        let module_loader = self.module_loader.swap();
        let global_this = self.global_this;
        let key_of_counted_load =
            (self.is_counted_load).then(|| self.non_threadsafe_input_specifier.clone());

        let referrer = core::mem::take(&mut self.non_threadsafe_referrer);
        let mut log = core::mem::replace(&mut self.log, bun_ast::Log::init());
        let (specifier, result) = match self.parse_error {
            Some(e) => (String::clone_utf8(&self.path_text), Err(e)),
            None => {
                let mut resolved_source = core::mem::take(&mut self.resolved_source);
                let out = core::mem::take(&mut self.non_threadsafe_input_specifier);
                debug_assert!(resolved_source.source_url.is_empty());
                resolved_source.source_url = out.create_if_different(&self.path_text);
                // A job reads a file: `Bun__transpileFile` gives it no blob and no plugin's text.
                let in_standalone_executable = vm.standalone_module_graph.is_some();
                resolved_source.is_static = VirtualMachine::is_file_on_disk_static(
                    in_standalone_executable,
                    &self.path_text,
                );
                (out, Ok(resolved_source))
            }
        };

        vm.transpiler_store.put(self);

        let fulfilled = fulfill(
            &global_this,
            promise,
            module_loader,
            result,
            &specifier,
            &referrer,
            &mut log,
        );
        if let Some(key) = key_of_counted_load {
            (vm.module_loader.source_files).did_load_on_thread(&key.to_utf8());
        }
        fulfilled
    }

    fn schedule(mut self: Unique<Self>, vm: &VirtualMachine) {
        self.ticket = Some(vm.ticket());
        // SAFETY: a field of the job that `run_from_worker_thread` takes back.
        unsafe { WorkPool::schedule(&raw mut (*self.into_raw()).work_task) };
    }

    unsafe fn run_from_worker_thread(work_task: *mut WorkPoolTask) {
        // SAFETY: the field that `schedule` handed to the pool.
        let mut this = unsafe {
            Unique::from_raw(bun_core::from_field_ptr!(
                TranspilerJob,
                work_task,
                work_task
            ))
        };
        // Transpile only while the VM still runs script; either way hand the job back to the JS thread.
        let ticket = (this.ticket.take()).expect("scheduled transpile job holds a ticket");
        if ticket.script_allowed() {
            this.run(&ticket);
        } else {
            this.dispatch_to_main_thread(&ticket);
        }
    }

    fn run(self: Unique<Self>, ticket: &crate::Ticket) {
        // Stack-local per call, bulk-freed on return. An earlier version hoisted
        // this to a per-worker-thread leaked `Box<MimallocArena>` (and a second
        // one inside a leaked `ASTMemoryAllocator`) and only `reset()` it at
        // the *start* of the next call. On a 64-core box ~40 thread-pool
        // workers each parse one or two modules then go idle, leaving ~80
        // undestroyed `mi_heap_t`s holding ~7 MB requested / ~10–11 MB
        // committed of dead AST between calls — the +12 % RSS regression seen
        // on `server/elysia`. The hoist existed only to manufacture a
        // `&'static Arena` for `Transpiler::set_arena`; the `Transpiler<'_>` copy below accepts `&arena`, so the hoist
        // bought nothing and cost RSS. `MimallocArena::Drop` =
        // `mi_heap_destroy`, so the per-call heap-churn is identical to a
        // start-of-call `reset()` but the worker holds **zero** retained pages
        // between calls.
        let arena = Arena::new();

        // `defer this.dispatchToMainThread()` — fires on every return path.
        let mut job = scopeguard::guard(self, |this| this.dispatch_to_main_thread(ticket));
        let this: &mut TranspilerJob = &mut job;

        // SAFETY contract: `vm` outlives the job (BACKREF — VM owns the store).
        // A raw pointer, because the JS thread is live on the same VM.
        let vm: *const VirtualMachine = this.vm;
        // SAFETY: a leaf field, which takes its own lock.
        let source_mappings = unsafe { &(*vm).source_mappings };
        // SAFETY: leaf-field read. Only the fields that are not cells are read through it.
        let debugger = || unsafe { (*vm).debugger.get() };

        // SAFETY: `vm` is the live owning VM (BACKREF — see note above);
        // atomic load on a leaf field, no `&VirtualMachine` formed.
        let store_generation = unsafe {
            (*vm)
                .transpiler_store
                .generation_number
                .load(Ordering::Relaxed)
        };
        if this.generation_number != store_generation {
            this.parse_error = Some(crate::CrateError::TranspilerJobGenerationMismatch);
            return;
        }

        // `borrowing()`: the AST node store and the
        // `AstVec` spill share `arena`'s heap and are bulk-freed when `arena`
        // drops at the end of `run()`.
        let mut ast_memory_store = ASTMemoryAllocator::borrowing(&arena);
        let _ast_scope = ast_memory_store.enter();

        let path = bun_paths::fs::Path::init(&this.path_text);
        let specifier = path.text;
        let loader = this.loader;
        let this_tag = this.resolved_source.tag;

        let mut cache = RuntimeTranspilerCache::default();

        let log = bun_ast::Log::init();
        let _log_clone_guard = scopeguard::guard(&mut this.log, |dst| {
            *dst = bun_ast::Log::init();
            log.append_to(dst);
        });

        // The whole Transpiler is copied by value here.
        // `Transpiler<'static>` is not `Clone`; we do
        // a bytewise copy. SAFETY: `vm.transpiler` is read via
        // a raw pointer; every internal raw pointer in the copy
        // still targets memory owned by `vm.transpiler` (resolver caches, define, env) which
        // outlives this stack frame; `vm.transpiler` is not concurrently mutated.
        // The by-value copy must not be deinitialized; `ManuallyDrop` suppresses Drop so owned
        // fields aren't double-freed against `vm.transpiler`.
        // The copy borrows the JS thread's log in two fields, which are replaced before the copy is used.
        let mut transpiler_storage = core::mem::ManuallyDrop::new(unsafe {
            let transpiler = &(*vm).transpiler;
            ptr::read(transpiler.as_ptr())
        });
        let transpiler: &mut Transpiler<'_> = &mut transpiler_storage;
        transpiler.set_arena(&arena);
        transpiler.resolver.log = &log;
        transpiler.resolver.package_manager_log = None;
        // The JS thread replaces the list that this refers to. A job resolves no `require()`.
        transpiler.resolver.commonjs_global_folders = None;
        // SAFETY: `resolver.opts` is a value field of this copy, which is never dropped, so an alias of the job's list, which outlives the copy, can overwrite its list.
        unsafe {
            ptr::write(
                &raw mut transpiler.resolver.opts.extra_cjs_extensions,
                ptr::read(&raw const this.extra_cjs_extensions),
            );
        }

        let hash = Watcher::get_hash(path.text);

        // this should be a cheap lookup because 24 bytes == 8 * 3 so it's read 3 machine words
        let is_node_override = strings::has_prefix_comptime(specifier, node_fallbacks::IMPORT_PATH);

        // Only
        // initialised on the `is_node_override` branch and only read through
        // `parse_options.virtual_source`.
        // The write is `Cow::Borrowed`/borrowed-path
        // only, so skipping `Drop` is sound.
        let mut fallback_source = core::mem::MaybeUninit::<bun_ast::Source>::uninit();

        let mut input_file = None;

        // SAFETY: leaf scalar field reads on `*vm`; see `vm` note above.
        let (vm_main, vm_main_hash) = unsafe { ((*vm).main(), (*vm).main_hash.get()) };
        let is_main = vm_main
            .is_some_and(|vm_main| vm_main_hash == hash && strings::eql_long(vm_main, path.text));

        let is_module_by_extension = path.is_file()
            && bun_resolver::module_type_from_ext(path.name().ext) == Some(ModuleType::Esm);
        let module_type: ModuleType = match this_tag {
            // The text of a `.mjs` file decides, not `"type": "commonjs"`.
            ResolvedSourceTag::PackageJsonTypeCommonjs if is_module_by_extension => {
                ModuleType::Unknown
            }
            ResolvedSourceTag::PackageJsonTypeCommonjs => ModuleType::Cjs,
            ResolvedSourceTag::PackageJsonTypeModule => ModuleType::Esm,
            _ => ModuleType::Unknown,
        };

        let mut data_url_body = Vec::new();
        let mut parse_options = ParseOptions {
            arena: &arena,
            log: &log,
            path,
            loader,
            dirname_fd: Fd::INVALID,
            file_descriptor: None,
            opened_file: Some(&mut input_file),
            macro_remappings: Default::default(),
            macro_last_argument: None,
            jsx: transpiler.options.jsx.clone(),
            ts_config: transpiler.options.ts_config,
            virtual_source: None,
            data_url_body: Some(&mut data_url_body),
            replace_exports: None,
            dont_bundle_twice: true,
            allow_commonjs: true,
            test_role: match transpiler.options.rewrite_jest_for_tests {
                true => TestRunRole::Import,
                false => TestRunRole::None,
            },
            set_breakpoint_on_first_line: debugger()
                .is_some_and(|d| d.set_breakpoint_on_first_line)
                && is_main
                && set_break_point_on_first_line(),
            runtime_transpiler_cache: if !RuntimeTranspilerCache::is_disabled() {
                Some(&mut cache)
            } else {
                None
            },
            // SAFETY: leaf-field read on `*vm.module_loader`; see `vm` note above.
            remove_cjs_module_wrapper: is_main
                && unsafe { (*vm).module_loader.eval_source.get().is_some() },
            module_type,
            keep_json_and_toml_as_one_statement: false,
            allow_bytecode_cache: true,
        };

        if is_node_override {
            if let Some(code) = node_fallbacks::contents_from_path(specifier) {
                let fallback_path = bun_paths::fs::Path::init_with_namespace(specifier, b"node");
                let src = fallback_source.write(bun_ast::Source {
                    path: fallback_path,
                    contents: std::borrow::Cow::Borrowed(code),
                    ..Default::default()
                });
                parse_options.virtual_source = Some(src);
            }
        }

        if let Some(own) = &this.aot_package_config {
            parse_options.apply_aot_package_config(own);
        }
        let parse_result = transpiler.parse_maybe_return_file_only::<false>(parse_options, None);

        if let Some(watcher) = &transpiler.resolver.watcher
            && let Some(file) = input_file
            && !is_node_override
            && bun_paths::is_absolute(path.text)
            && !strings::contains(path.text, b"node_modules")
        {
            let _ = watcher.add_file(file, path.text, hash);
        }

        // The block moves the whole `Option`, so its borrow of `data_url_body` ends with the print.
        let Some(mut parse_result) = ({ parse_result }) else {
            this.parse_error = Some(crate::CrateError::ParseError);
            return;
        };

        // SAFETY: leaf scalar field read; see `vm` note above. Inlined
        // `VirtualMachine::use_isolation_source_provider_cache` to avoid forming
        // `&VirtualMachine`.
        let use_isolation_source_provider_cache = unsafe { (*vm).test_isolation_enabled.get() }
            && !bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_DISABLE_ISOLATION_SOURCE_CACHE::get()
                .unwrap_or(false);

        if let Some(mut entry) = cache.entry.take() {
            let system = match entry.metadata.module_type {
                CacheModuleType::Cjs => ModuleSystem::CommonJs,
                _ => ModuleSystem::Esm,
            };
            source_mappings.put_mappings(
                &parse_result.source,
                MutableString {
                    list: core::mem::take(&mut entry.sourcemap).into_vec(),
                },
                system,
            );

            if bun_core::env::DUMP_SOURCE {
                dump_source_string(source_mappings, specifier, entry.output_code.byte_slice());
            }

            let module_info = if use_isolation_source_provider_cache
                && entry.metadata.module_type != CacheModuleType::Cjs
                && !entry.esm_record.is_empty()
            {
                analyze_transpiled_module::ModuleInfoDeserialized::create_from_cached_record(
                    &entry.esm_record,
                )
            } else {
                None
            };

            this.resolved_source = ResolvedSource {
                source_code: core::mem::take(&mut entry.output_code),
                is_commonjs_module: entry.metadata.module_type == CacheModuleType::Cjs,
                module_info,
                tag: this_tag,
                ..Default::default()
            };

            return;
        }

        if !matches!(parse_result.already_bundled, AlreadyBundled::None) {
            let already_bundled = core::mem::take(&mut parse_result.already_bundled);
            let is_commonjs_module = already_bundled.is_common_js();
            let bytecode_cache =
                crate::resolved_source::Bytecode::owned(already_bundled.into_bytecode());
            this.resolved_source = ResolvedSource {
                source_code: String::clone_latin1(&parse_result.source.contents),
                already_bundled: true,
                bytecode_cache,
                is_commonjs_module,
                tag: this_tag,
                ..Default::default()
            };
            this.resolved_source.source_code.ensure_hash();
            return;
        }

        for import_record in parse_result.ast.import_records.as_mut_slice() {
            let import_record: &mut ImportRecord = import_record;

            if let Some(replacement) = HardcodedAlias::get(
                import_record.path.text,
                transpiler.options.target,
                HardcodedAliasCfg {
                    rewrite_jest_for_tests: transpiler.options.rewrite_jest_for_tests,
                },
            ) {
                // As in `Linker::link`, because both fill the transpiler's cache.
                if replacement.tag == bun_ast::ImportRecordTag::Builtin
                    && import_record.kind.is_common_js()
                {
                    continue;
                }
                // The `module.import` tracing channel publishes it as it is written.
                if replacement.is_node_builtin()
                    && import_record.kind == bun_ast::ImportKind::Dynamic
                {
                    continue;
                }
                import_record.path.text = replacement.path.as_bytes();
                import_record.tag = replacement.tag;
                import_record
                    .flags
                    .insert(ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS);
                continue;
            }

            if let Some(builtin) = HardcodedAlias::bun_prefixed_builtin(import_record.path.text) {
                import_record.path = bun_paths::fs::Path::init(builtin);
                import_record
                    .flags
                    .insert(ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS);
            }
        }

        let mut source_code_printer =
            scopeguard::guard(SOURCE_CODE_PRINTER.take().unwrap_or_default(), |printer| {
                SOURCE_CODE_PRINTER.set(Some(printer));
            });

        source_code_printer.ctx.reset();

        // Cap buffer size to prevent unbounded growth
        const MAX_BUFFER_CAP: usize = 512 * 1024;
        if source_code_printer.ctx.buffer.list.capacity() > MAX_BUFFER_CAP {
            // printer.ctx.buffer.deinit() → Drop
            let writer = BufferWriter::init();
            **source_code_printer = BufferPrinter::init(writer);
        }

        let printed_ast = PrintedAst::new(&parse_result.ast);
        let system = printed_ast.system;
        let mut module_info: Option<Box<analyze_transpiled_module::ModuleInfo>> =
            if use_isolation_source_provider_cache
                && system == ModuleSystem::Esm
                && loader.is_java_script_like()
            {
                Some(analyze_transpiled_module::ModuleInfo::create(loader))
            } else {
                None
            };
        // Propagate top-level-await to the cached
        // module record. Without this, modules cached via the isolation source
        // provider (used under --isolate / --parallel) are reported to JSC as
        // having no TLA, so the module's evaluation promise resolves before the
        // top-level-await actually completes — causing the caller's
        // `wait_for_promise` on the preload to return early.
        if let Some(mi) = module_info.as_deref_mut() {
            mi.flags.has_tla = !parse_result.ast.top_level_await_keyword.is_empty();
        }

        let print_result = {
            let mapper = RuntimeSourceMapHandler {
                source_mappings,
                debugger: debugger(),
                cache: &cache,
                system,
            };
            transpiler.print_with_source_map(
                // Same per-call `arena` that `transpiler.set_arena(&arena)`
                // and `parse_options.arena` used to build `parse_result.ast`.
                &arena,
                parse_result,
                &mut source_code_printer,
                js_printer::Format::EsmAscii,
                &mapper,
                module_info.as_deref_mut(),
            )
        };
        drop(data_url_body);
        if let Err(err) = print_result {
            drop(module_info);
            this.parse_error = Some(err.into());
            return;
        }

        if bun_core::env::DUMP_SOURCE {
            dump_source(source_mappings, specifier, &source_code_printer);
        }

        let source_code = 'brk: {
            let written = source_code_printer.ctx.get_written();

            let result = String::clone_latin1(written);

            // SAFETY: leaf scalar field read on `*vm`; see `vm` note above.
            if written.len() > 1024 * 1024 * 2 || unsafe { (*vm).smol } {
                // printer.ctx.buffer.deinit() → Drop
                let writer = BufferWriter::init();
                **source_code_printer = BufferPrinter::init(writer);
            }
            // else: the thread-local keeps the buffer.

            // In a benchmarking loading @babel/standalone 100 times:
            //
            // After ensureHash:
            // 354.00 ms    4.2%    354.00 ms           WTF::StringImpl::hashSlowCase() const
            //
            // Before ensureHash:
            // 506.00 ms    6.1%    506.00 ms           WTF::StringImpl::hashSlowCase() const
            //
            result.ensure_hash();

            break 'brk result;
        };
        this.resolved_source = ResolvedSource {
            module_info: module_info.map(|mi| {
                use analyze_transpiled_module::ModuleInfoExt;
                mi.into_deserialized()
            }),
            tag: this_tag,
            ..ResolvedSource::printed(printed_ast, source_code)
        };

        // `arena` and `ast_memory_store` drop here (after `_ast_scope` restores
        // the thread-local AST heap pointer), `mi_heap_destroy`ing every parse
        // / AST allocation made by this call. Nothing references them past
        // this point — `source_code` above is a fresh WTF::String copy.
    }
}
