//! The parts of Python support that need the CLI or the event loop. The language is in JavaScriptCore.

mod compression;
#[cfg(unix)]
mod installation;
mod library;

use core::any::Any;
use core::cell::Cell;
use core::ffi::{CStr, c_char, c_int};
use core::ptr::NonNull;
use core::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

use bun_ast::python::COMPILED_HOST;
use bun_core::{ZBox, env_var, strings};
use bun_jsc::virtual_machine::{PythonMain, SaveVariable, VirtualMachine};
use bun_jsc::{JSGlobalObject, JSValue, StringJsc as _};
use bun_paths::Path;
use bun_standalone_graph::Graph;

use crate::cli::test::parallel::runner as ParallelRunner;

static PRETEND_TO_BE_PYTHON: AtomicBool = AtomicBool::new(false);
static HAS_STARTED: AtomicBool = AtomicBool::new(false);
static HOST_IN_EXECUTABLE: OnceLock<usize> = OnceLock::new();

unsafe extern "C" {
    safe fn Bun__Python__didPreload(global: &JSGlobalObject, path: &bun_core::String);
    safe fn Bun__Python__isUpToPlugin(global: &JSGlobalObject, path: &bun_core::String) -> bool;
    fn Bun__Python__realFile(path: *const c_char) -> *mut c_char;
    fn Bun__Python__startMain(
        global: &JSGlobalObject,
        arguments: *const *const c_char,
        count: usize,
        is_host: bool,
        follows_js: bool,
        is_script: bool,
    );
    safe fn Bun__Python__runMain(global: &JSGlobalObject, may_run_again: bool) -> c_int;
    pub(crate) safe fn Bun__Python__willLoadLibrary();
    safe fn Bun__Python__rememberInheritedState();
    #[cfg(unix)]
    safe fn us_loop_next_descriptor(_: &bun_uws::Loop, first: c_int, vacates: c_int) -> c_int;
    #[cfg(unix)]
    safe fn us_loop_did_fork(event_loop: &bun_uws::Loop);
    #[cfg(unix)]
    safe fn us_loop_close_descriptors(event_loop: &bun_uws::Loop);
    #[cfg(unix)]
    safe fn us_loop_open_descriptors(event_loop: &bun_uws::Loop) -> c_int;
}

/// With the links that lead to this executable.
fn path_given_to_exec() -> Option<&'static [u8]> {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    // SAFETY: if there is such an entry, it is a C string that lives as long as the process.
    unsafe {
        let path = (libc::getauxval(libc::AT_EXECFN) as *const c_char).as_ref()?;
        Some(core::ffi::CStr::from_ptr(path).to_bytes())
    }
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    {
        static PATH: bun_core::Once<Option<Vec<u8>>> = bun_core::Once::new();
        let find = || Some(std::env::current_exe().ok()?.into_os_string());
        (PATH.get_or_init(|| Some(find()?.into_encoded_bytes()))).as_deref()
    }
}

/// The path, what it links to, and so on.
fn links_from(path: &[u8]) -> impl Iterator<Item = Path> {
    let follow = |link: &Path| {
        let mut target = [0; bun_paths::MAX_PATH_BYTES];
        let len = bun_sys::readlink(link, &mut target).ok()?;
        Some(match &target[..len] {
            absolute @ [b'/', ..] => Path::join(&[absolute]),
            relative => Path::join(&[bun_paths::dirname_or_root(link), relative]),
        })
    };
    let mut last = None;
    core::iter::from_fn(move || {
        last = last
            .as_ref()
            .map_or_else(|| Some(Path::join(&[path])), follow);
        last.as_ref().map(|path| Path::join(&[path]))
    })
    .take(8)
}

fn started_as() -> &'static [u8] {
    static PATH: bun_core::Once<Option<Path>> = bun_core::Once::new();
    // `subprocess.Popen(["anything"], executable=sys.executable)`
    let path = PATH.get_or_init(|| {
        links_from(path_given_to_exec()?)
            .take_while(|path| !bun_paths::basename(path).starts_with(b"bun"))
            .find(|path| {
                let name = bun_paths::basename(path);
                name.starts_with(b"python-") || name == b"python" || name.starts_with(b"python3")
            })
    });
    match path {
        Some(path) => path,
        None => bun_core::argv().iter().next().unwrap_or_default(),
    }
}

fn command_name() -> &'static [u8] {
    bun_paths::basename(started_as())
}

/// A Python program gets the process as its parent left it.
pub(crate) fn will_initialize_process() {
    let names_python = |argument: &[u8]| argument == b"python" || argument.ends_with(b".py");
    if command_name().starts_with(b"python") || bun_core::argv().iter().any(names_python) {
        #[cfg(unix)]
        installation::run_original();
        Bun__Python__rememberInheritedState();
    }
}

fn is_subcommand() -> bool {
    let first = bun_core::argv()
        .iter()
        .nth(1 + bun_core::bun_options_argc());
    first == Some(b"python") && Graph::get_ref().is_none()
}

pub(crate) fn is_python_command() -> bool {
    command_name().starts_with(b"python") || is_subcommand()
}

pub(crate) fn pretend_to_be_python() {
    PRETEND_TO_BE_PYTHON.store(true, Ordering::Relaxed);
}

/// Without a script, the command line is that of `python`.
fn start(vm: &VirtualMachine, script: Option<&[u8]>, follows_js: bool) {
    let argv = bun_core::argv();
    let arguments: Vec<ZBox> = if let Some(script) = script {
        [&b""[..], script]
            .into_iter()
            .chain(vm.argv.iter().map(|argument| &argument[..]))
            .map(ZBox::from_bytes)
            .collect()
    } else {
        let is_named_python = command_name().starts_with(b"python");
        let first = 1 + bun_core::bun_options_argc() + usize::from(!is_named_python);
        let program = match argv.iter().next().unwrap_or_default() {
            _ if !is_named_python => b"",
            b"" => &b"python3"[..],
            program => program,
        };
        (core::iter::once(program).chain(argv.iter().skip(first)))
            .map(ZBox::from_bytes)
            .collect()
    };
    let pointers = arguments.iter().map(|argument| argument.as_ptr());
    let pointers: Vec<_> = pointers.chain([core::ptr::null()]).collect();
    let is_host = command_name() == b"python-host";
    let _entered = vm.event_loop().enter_scope_without_checkpoint();
    // SAFETY: `pointers` holds NUL-terminated strings that `arguments` keeps alive for the call.
    unsafe {
        Bun__Python__startMain(
            vm.global(),
            pointers.as_ptr(),
            arguments.len(),
            is_host,
            follows_js,
            script.is_some(),
        )
    };
    vm.python_main.set(PythonMain::Due);
}

pub(crate) fn run_main_if_due(vm: &VirtualMachine) {
    while vm.python_main.get() == PythonMain::Due {
        vm.python_main.set(PythonMain::Running);
        let _entered = vm.event_loop().enter_scope_without_checkpoint();
        let code = Bun__Python__runMain(vm.global(), vm.is_watcher_enabled());
        vm.python_main.set(PythonMain::Ended);
        if let Ok(code) = u8::try_from(code) {
            crate::node::node_process::exit(vm.global(), code);
        }
        vm.drain_microtasks();
        if vm.hot_reload_deferred.get() {
            vm.reload();
        }
    }
}

/// What `sys.executable` ends with in a compiled program.
fn number_of_host() -> Option<&'static [u8]> {
    let name = command_name().strip_prefix(b"python-")?;
    Some(&name[strings::index_of(name, b"-bun-")? + 5..])
}

fn takes_arguments_of_python() -> bool {
    PRETEND_TO_BE_PYTHON.load(Ordering::Relaxed) || number_of_host().is_some()
}

/// The scripts that know what the bundles and plugins of the parent process have for Python.
fn hosts() -> Vec<Box<[u8]>> {
    let number = number_of_host().and_then(|it| bun_core::fmt::parse_int::<usize>(it, 10).ok());
    let files = Graph::get_ref().map_or(&[][..], |graph| graph.files.values());
    let embedded = number.map(|it| files.get(it).map_or(COMPILED_HOST, |file| file.name));
    let listed = strings::split(env_var::BUN_PYTHON_PRELOAD.get().unwrap_or_default(), b"\n");
    let listed = listed.map(|line| strings::trim_prefix(line, b"+"));
    let listed = listed.filter(|path| bun_sys::exists(path));
    embedded.into_iter().chain(listed).map(Box::from).collect()
}

/// Then the packages of the program come before those of the bundle.
#[unsafe(no_mangle)]
extern "C" fn Bun__Python__isDependency(global: &JSGlobalObject, host: &bun_core::String) -> bool {
    let host = host.to_utf8();
    let mut listed = strings::split(env_var::BUN_PYTHON_PRELOAD.get().unwrap_or_default(), b"\n");
    if let Some(line) = listed.find(|line| strings::trim_prefix(line, b"+") == &*host) {
        return line != &*host;
    }
    strings::last_index_of(&host, b"/node_modules/").is_some_and(|start| {
        let mut ends = (start + 14..host.len()).filter(|&it| host[it] == b'/');
        let end = ends.nth(host[start + 14..].starts_with(b"@").into());
        let main = global.bun_vm().main().unwrap_or_default();
        end.is_some_and(|end| !main.starts_with(&host[..=end]))
    })
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__setHostInExecutable(path: &bun_core::String) -> bool {
    let path = path.to_utf8();
    let number = match &*path {
        b"compiled" => Some(usize::MAX),
        path => Graph::get_ref().and_then(|graph| graph.files.get_index(path)),
    };
    number.map(|it| HOST_IN_EXECUTABLE.set(it)).is_some()
}

pub(crate) fn is_main(vm: &VirtualMachine, entry: Option<&[u8]>) -> bool {
    let loaders = &vm.transpiler.get().options.loaders;
    let path = entry.map(bun_resolver::fs::Path::init);
    let loader = path.and_then(|it| crate::jsc_hooks::loader_for_path(&it, loaders));
    takes_arguments_of_python()
        || (loader == Some(bun_ast::Loader::Python) && Graph::get_ref().is_none())
}

pub(crate) fn has_started() -> bool {
    HAS_STARTED.load(Ordering::Relaxed)
}

fn real_file(path: &[u8]) -> Option<ZBox> {
    let path = std::ffi::CString::new(path).ok()?;
    // SAFETY: a C string goes in, and one from `malloc` comes out.
    unsafe {
        let real = NonNull::new(Bun__Python__realFile(path.as_ptr()))?;
        let copy = ZBox::from_bytes(CStr::from_ptr(real.as_ptr()).to_bytes());
        libc::free(real.as_ptr().cast());
        Some(copy)
    }
}

/// For one that only Python sees.
pub(crate) fn find_real_file(path: &[u8]) -> Option<Vec<u8>> {
    let may_be_one = path.starts_with(b"/$bunfs") || strings::contains(path, b"/python3.15");
    let is_known = |graph: &Graph| graph.contains_file(path) || graph.find_dir(path);
    if !has_started() || !may_be_one || Graph::get_ref().is_some_and(is_known) {
        return None;
    }
    Some(real_file(path)?.to_vec())
}

pub(crate) fn did_enter_directory_in_executable(directory: &[u8]) {
    if has_started()
        && let Some(copy) = real_file(directory)
    {
        let _ = bun_sys::chdir(&copy);
    }
}

pub(crate) fn did_preload(vm: &VirtualMachine, paths: &[&[u8]]) {
    for path in paths {
        Bun__Python__didPreload(vm.global(), &bun_core::String::clone_utf8(path));
    }
}

/// Returns what has become of a preload that failed, or of an entry point that is up to a plugin.
pub(crate) fn start_main(
    vm: &VirtualMachine,
    entry: Option<&[u8]>,
) -> Option<bun_jsc::CrateResult<*mut bun_jsc::JSInternalPromise>> {
    let entry = entry.filter(|_| !takes_arguments_of_python());
    if entry.is_none() {
        vm.preload.set(hosts());
    }
    let has_preloads = !vm.preload.get().is_empty();
    #[cfg(unix)]
    if !has_preloads && !vm.is_watcher_enabled() && vm.debugger.get().is_none() {
        us_loop_close_descriptors(vm.uws_loop());
    }
    start(vm, entry, has_preloads);
    match has_preloads.then(|| crate::jsc_hooks::load_preloads(vm)) {
        Some(Ok(promise)) if promise.is_null() => {
            let path = bun_core::String::clone_utf8(entry?);
            Bun__Python__isUpToPlugin(vm.global(), &path).then(|| {
                vm.python_main.set(PythonMain::None);
                vm.load_entry_point(entry)
            })
        }
        result => result,
    }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__watchFile(path: *const u8, len: usize) -> bool {
    // SAFETY: the caller passes a string.
    let path = unsafe { core::slice::from_raw_parts(path, len) };
    let is_library = |path| strings::contains(path, b"/lib/python3");
    let vm = VirtualMachine::get();
    let is_watching = vm.is_watcher_enabled() || ParallelRunner::lists_loaded_files();
    if is_watching && !path.ends_with(b".pyc") && !is_library(path) {
        crate::jsc_hooks::auto_watch_file(vm, path);
        ParallelRunner::note_loaded_file(path);
    }
    vm.is_watcher_enabled()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__mayRestart() -> bool {
    let vm = VirtualMachine::get();
    vm.is_watcher_enabled() || !vm.is_main_thread.get()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__isEvaluating(global: &JSGlobalObject) -> bool {
    (global.bun_vm().main()).is_none_or(|main| main.ends_with(b"/[eval]"))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__didChangeDirectory(global: Option<&JSGlobalObject>) {
    let vm = global.map(JSGlobalObject::bun_vm);
    if let Some(vm) = vm.filter(|vm| vm.test_isolation_enabled.get()) {
        vm.test_isolation_state.saved_cwd.with_mut(|saved| {
            saved.get_or_insert_with(|| vm.top_level_dir().into());
        });
    }
    let _ = VirtualMachine::adopt_process_cwd();
    bun_core::set_working_directory_in_executable(None);
}

#[unsafe(no_mangle)]
#[cfg(unix)]
extern "C" fn Bun__Python__openEventLoop(global: &JSGlobalObject) -> bool {
    us_loop_open_descriptors(global.bun_vm().uws_loop()) != 0
}

#[unsafe(no_mangle)]
#[cfg(unix)]
extern "C" fn Bun__Python__fileOfEventLoop(
    global: &JSGlobalObject,
    first: c_int,
    vacates: bool,
) -> c_int {
    us_loop_next_descriptor(global.bun_vm().uws_loop(), first, vacates.into())
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__holdLocks(holds: bool) {
    thread_local!(static HELD: Cell<Option<Box<dyn Any>>> = const { Cell::new(None) });
    HELD.set(holds.then(|| {
        let resolver = bun_resolver::resolver::RESOLVER_MUTEX.lock_guard();
        let entries = &bun_resolver::fs::FileSystem::get().fs.entries_mutex;
        Box::new((resolver, entries.lock_guard(), library::lock())) as _
    }));
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__hasWorkers(global: &JSGlobalObject) -> bool {
    global.bun_vm().has_other_script_threads()
}

/// # Safety
/// In the child.
#[unsafe(no_mangle)]
#[cfg(unix)]
unsafe extern "C" fn Bun__Python__didFork(global: &JSGlobalObject) {
    use bun_core::fork::overwrite;
    let (vm, state) = (global.bun_vm(), crate::jsc_hooks::runtime_state());
    let timers = crate::jsc_hooks::timer_all();
    us_loop_did_fork(vm.uws_loop());
    timers.cancel_all_timeout_objects();
    // SAFETY: there is no other thread, and none of this is borrowed while script runs.
    unsafe {
        timers.disarm_all_for_vm_teardown();
        vm.did_fork();
        overwrite(&raw const state.dns_resolver, Default::default());
        overwrite(&raw const state.stat_watcher_scheduler, Default::default());
        bun_threading::did_fork();
        bun_http::http_thread::did_fork();
        bun_spawn::process::waiter_thread_posix::did_fork();
        crate::api::js_bundle_completion_task::bundle_thread::did_fork();
        crate::dns_jsc::internal::did_fork();
        crate::node::path_watcher::did_fork();
        crate::webcore::blob::fd_job::did_fork();
    }
    bun_core::fork::start_generation();
    let counts = [&timers.active_timer_count, &timers.immediate_ref_count];
    let active = counts.iter().filter(|count| count.get() > 0).count();
    vm.uws_loop().active.set(active as u32);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__installation() -> *const c_char {
    HAS_STARTED.store(true, Ordering::Relaxed);
    if let Some(directory) = bun_core::working_directory_in_executable() {
        did_enter_directory_in_executable(directory);
    }
    #[cfg(unix)]
    if Graph::get_ref().is_none()
        && let Some(path) = installation::find_or_create(started_as())
    {
        return Box::leak(Box::new(ZBox::from_vec(path))).as_ptr();
    }
    core::ptr::null()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__startLoadedMain(
    global: &JSGlobalObject,
    script: &bun_core::String,
    is_main: bool,
) -> bool {
    let vm = global.bun_vm();
    if !vm.is_main_thread.get() {
        return false;
    }
    if takes_arguments_of_python() {
        return vm.is_in_preload.get();
    }
    let is_main = is_main && vm.python_main.get() == PythonMain::None;
    if is_main {
        start(vm, Some(&script.to_utf8()), false);
    }
    is_main
}

#[unsafe(no_mangle)]
#[cfg(unix)]
extern "C" fn Bun__Python__executable() -> *const c_char {
    let host = HOST_IN_EXECUTABLE.get().map(usize::to_string);
    let suffix = format!("-bun-{}", host.unwrap_or_default());
    let path = bun_install::RunCommand::create_python_shim(&suffix).unwrap_or_default();
    Box::leak(Box::new(ZBox::from_vec(path))).as_ptr()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__runEventLoopOnce(global: &JSGlobalObject) {
    global.bun_vm().event_loop().tick_beneath_script();
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__runJobs(global: &JSGlobalObject) {
    global.bun_vm().drain_microtasks();
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__depthOfCallbacks(global: &JSGlobalObject) -> c_int {
    global.bun_vm().event_loop().depth_of_callbacks() as c_int
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__keepEventLoopAlive(global: &JSGlobalObject, keeps_alive: bool) {
    let event_loop = global.bun_vm().event_loop();
    if keeps_alive {
        event_loop.ref_keep_alive();
    } else {
        event_loop.unref_keep_alive();
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__wakeEventLoop(global: &JSGlobalObject) {
    VirtualMachine::wake_from_any_thread(global);
}

/// Python programs try to import what may not be there, which must not install a package of that name.
#[unsafe(no_mangle)]
extern "C" fn Bun__Python__resolve(
    global: &JSGlobalObject,
    specifier: &bun_core::String,
    source: &bun_core::String,
) -> JSValue {
    bun_jsc::to_js_host_call(global, || match VirtualMachine::resolve_without_installing(
        global, specifier, source,
    )? {
        Some(path) => path.into_js(global),
        None => Ok(JSValue::UNDEFINED),
    })
}

#[repr(C)]
struct Identity {
    vm: *mut VirtualMachine,
    state: *mut crate::jsc_hooks::RuntimeState,
    locals: *const bun_core::vm_local::Table,
    thread_id: usize,
    stamp: u64,
}

struct Guest;

impl Drop for Guest {
    fn drop(&mut self) {
        bun_core::Output::flush();
        bun_ast::expr::data::Store::deinit();
        bun_ast::stmt::data::Store::deinit();
    }
}

/// # Safety
/// `identity` is zero or from this function, and only one thread at a time makes use of it.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__swapIdentity(identity: &mut Identity, is_own: bool) {
    thread_local!(static GUEST: Guest = {
        bun_core::Output::Source::configure_thread();
        bun_core::StackCheck::configure_thread();
        bun_ast::initialize_store();
        Guest
    });
    if !is_own {
        let _ = GUEST.try_with(|_| ());
    } else if identity.vm.is_null() {
        bun_core::vm_local::prepare_to_share();
    }
    // SAFETY: the VM and its thread outlive the Python threads that can take its lock.
    unsafe {
        VirtualMachine::swap_on_this_thread(&mut identity.vm);
        bun_core::vm_local::swap(&mut identity.locals);
    }
    crate::jsc_hooks::swap_runtime_state(&mut identity.state);
    bun_core::thread_id::swap(&mut identity.thread_id);
    bun_alloc::MimallocArena::swap_thread_stamp(&mut identity.stamp);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__didSwitchThreads() {
    VirtualMachine::get().did_switch_threads();
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__saveVariablesOfThread(save: SaveVariable) {
    VirtualMachine::get().save_variables_of_thread(save);
    let state = crate::jsc_hooks::runtime_state();
    save.cell(&state.matcher_pass, core::ptr::null());
}
