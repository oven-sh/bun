//! The parts of Python support that need the CLI or the event loop. The language is in JavaScriptCore.

mod compression;
#[cfg(unix)]
mod installation;
mod library;

use core::ffi::{c_char, c_int};
use core::sync::atomic::{AtomicBool, Ordering};

use bun_core::{ZBox, strings};
use bun_jsc::virtual_machine::{SaveVariable, VirtualMachine};
use bun_jsc::{JSGlobalObject, JSValue, StringJsc as _};
use bun_paths::Path;
use bun_standalone_graph::Graph;

static PRETEND_TO_BE_PYTHON: AtomicBool = AtomicBool::new(false);
static IS_MAIN_OF_EXECUTABLE: AtomicBool = AtomicBool::new(false);

unsafe extern "C" {
    fn Bun__Python__runMain(
        global: &JSGlobalObject,
        arguments: *const *const c_char,
        count: usize,
        is_host: bool,
    ) -> c_int;
    pub(crate) safe fn Bun__Python__willLoadLibrary();
    safe fn Bun__Python__rememberInheritedState();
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

/// What `sys.executable` ends with in a compiled program. The entry point of a bundle knows the JavaScript modules that Python imports.
const SKIPS_ENTRY_POINT: &str = "-bun";
const RUNS_ENTRY_POINT: &str = "-bun-main";

/// Without a script, the command line is that of `python`.
fn run(vm: &VirtualMachine, script: Option<&[u8]>) -> u8 {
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
    let code =
        unsafe { Bun__Python__runMain(vm.global(), pointers.as_ptr(), arguments.len(), is_host) };
    if code == 0 {
        vm.drain_microtasks();
    }
    code as u8
}

fn is_started_as(suffix: &str) -> bool {
    command_name().starts_with(b"python-") && command_name().ends_with(suffix.as_bytes())
}

fn takes_arguments_of_python() -> bool {
    PRETEND_TO_BE_PYTHON.load(Ordering::Relaxed) || is_started_as(SKIPS_ENTRY_POINT)
}

pub(crate) fn is_main(entry: Option<&[u8]>) -> bool {
    takes_arguments_of_python()
        || entry.is_some_and(|entry| entry.ends_with(b".py") && Graph::get_ref().is_none())
}

/// Returns what has become of a preload that failed.
pub(crate) fn run_main(
    vm: &VirtualMachine,
    entry: Option<&[u8]>,
) -> Option<bun_jsc::CrateResult<*mut bun_jsc::JSInternalPromise>> {
    let entry = entry.filter(|_| !takes_arguments_of_python());
    if entry.is_some() && !vm.preload.get().is_empty() {
        match crate::jsc_hooks::load_preloads(vm) {
            Ok(promise) if promise.is_null() => {}
            failure => return Some(failure),
        }
    } else if !vm.is_watcher_enabled() && vm.debugger.get().is_none() {
        #[cfg(unix)]
        us_loop_close_descriptors(vm.uws_loop());
    }
    let code = run(vm, entry);
    if code != 0 && !vm.is_watcher_enabled() {
        crate::node::node_process::exit(vm.global(), code);
    }
    None
}

#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__watchFile(path: *const u8, len: usize) {
    // SAFETY: the caller passes a string.
    let path = unsafe { core::slice::from_raw_parts(path, len) };
    let is_library = |path| strings::contains(path, b"/lib/python3");
    let vm = VirtualMachine::get();
    if vm.is_watcher_enabled() && !path.ends_with(b".pyc") && !is_library(path) {
        crate::jsc_hooks::auto_watch_file(vm, path);
    }
}

#[unsafe(no_mangle)]
#[cfg(unix)]
extern "C" fn Bun__Python__openEventLoop(global: &JSGlobalObject) -> bool {
    us_loop_open_descriptors(global.bun_vm().uws_loop()) != 0
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__installation() -> *const c_char {
    #[cfg(unix)]
    if Graph::get_ref().is_none()
        && let Some(path) = installation::find_or_create(started_as())
    {
        return Box::leak(Box::new(ZBox::from_vec(path))).as_ptr();
    }
    core::ptr::null()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__runBundledMain(
    global: &JSGlobalObject,
    script: &bun_core::String,
) -> u8 {
    IS_MAIN_OF_EXECUTABLE.store(Graph::get_ref().is_some(), Ordering::Relaxed);
    let script = script.to_utf8();
    let script = (!is_started_as(RUNS_ENTRY_POINT)).then_some(&*script);
    run(global.bun_vm(), script)
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__executable() -> *const c_char {
    let suffix = match IS_MAIN_OF_EXECUTABLE.load(Ordering::Relaxed) {
        true => RUNS_ENTRY_POINT,
        false => SKIPS_ENTRY_POINT,
    };
    let path = bun_install::RunCommand::create_python_shim(suffix).unwrap_or_default();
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
