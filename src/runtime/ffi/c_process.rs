//! What C code shares with the rest of the process: the arguments, the standard streams, the handlers of faults and the way out.

use bun_bundler::c::compiler::Find;
use bun_cc::{Export, Interface};
use bun_cc_runtime::Backend;
use bun_core::Mutex;
use core::cell::Cell;
use core::ffi::{CStr, c_int, c_void};
use std::sync::Once;

pub(super) use os::{Alone, ENTRY_POINTS, arguments_for, exit};

/// For the parameters of an entry point, each of which is an integer or a pointer.
pub(super) type Arguments = [usize; 4];

#[derive(Copy, Clone)]
struct Handler {
    function: usize,
    argument: usize,
    /// An address in the program with which it ends.
    owner: usize,
}

impl Handler {
    fn without_argument(function: usize) -> Handler {
        Handler {
            function,
            argument: 0,
            owner: function,
        }
    }

    fn call(self) {
        // SAFETY: the address of a C function with no more than this parameter, whose code stays until `finish`.
        unsafe { core::mem::transmute::<usize, extern "C" fn(usize)>(self.function)(self.argument) }
    }
}

static AT_EXIT: Mutex<Vec<Handler>> = Mutex::new(Vec::new());
static AT_QUICK_EXIT: Mutex<Vec<Handler>> = Mutex::new(Vec::new());

/// `napi_module`
pub(super) type NapiModule = [usize; 9];

thread_local! {
    static REGISTERED: Cell<Vec<NapiModule>> = const { Cell::new(Vec::new()) };
}

unsafe extern "C" {
    safe fn Bun__onExit();
    fn Bun__C__optimize(input: *const c_void);
    safe fn Bun__C__hashOfDeclarations() -> u32;
}

unsafe extern "C" fn initialize_and_optimize(input: *const c_void) {
    static INITIALIZED: Once = Once::new();
    INITIALIZED.call_once(|| bun_jsc::initialize(Default::default()));
    // SAFETY: passed on from the compiler.
    unsafe { Bun__C__optimize(input) }
}

#[derive(Copy, Clone)]
pub(super) enum Engine {
    Runs,
    StartsWhenNeeded,
}

#[inline(never)]
fn backend_of(engine: Engine) -> Option<Backend> {
    let optimize = match engine {
        Engine::Runs => Bun__C__optimize,
        Engine::StartsWhenNeeded => initialize_and_optimize,
    };
    // SAFETY: these are the two functions of `JSC::AOT::C`.
    unsafe { Backend::new(optimize, Bun__C__hashOfDeclarations()) }
}

pub(super) fn backend(engine: Engine) -> Option<Backend> {
    bun_removable_features::call_removable!(Jit, ReturnDefault, backend_of, engine)
}

#[unsafe(no_mangle)]
fn __bun_runtime_backend_for_c() -> Option<Backend> {
    backend(Engine::StartsWhenNeeded)
}

fn call_last_first(handlers: &Mutex<Vec<Handler>>, is_due: &dyn Fn(usize) -> bool) {
    loop {
        let mut left = handlers.lock();
        let Some(at) = left.iter().rposition(|it| is_due(it.owner)) else {
            break;
        };
        let handler = left.remove(at);
        drop(left);
        handler.call();
    }
}

pub(super) extern "C" fn before_exit() {
    call_last_first(&AT_EXIT, &|_| true);
    os::flush_streams();
}

/// Neither Bun nor the C library knows of the other's handlers.
fn prepare() {
    static PREPARED: Once = Once::new();
    PREPARED.call_once(|| {
        bun_core::Global::add_exit_callback(before_exit);
        os::prepare(Bun__onExit);
    });
}

/// Returns what the constructors have registered.
pub(super) fn start(code: &Interface) -> Vec<NapiModule> {
    prepare();
    let destructors = code.destructors.iter().copied();
    (AT_EXIT.lock()).extend(destructors.map(Handler::without_argument));
    #[cfg(windows)]
    os::add_callbacks_for_threads(&code.callbacks_for_threads);
    let outer = REGISTERED.take();
    for &constructor in &code.constructors {
        Handler::without_argument(constructor).call();
    }
    REGISTERED.replace(outer)
}

/// For code that is about to be freed.
pub(super) fn finish(holds: &dyn Fn(usize) -> bool) {
    call_last_first(&AT_EXIT, holds);
    AT_QUICK_EXIT.lock().retain(|it| !holds(it.owner));
}

extern "C" fn napi_module_register(module: Option<&NapiModule>) {
    let mut registered = REGISTERED.take();
    registered.push(module.copied().unwrap_or_default());
    REGISTERED.set(registered);
}

extern "C" fn at_exit(function: usize) -> c_int {
    AT_EXIT.lock().push(Handler::without_argument(function));
    0
}

extern "C" fn at_exit_of(function: usize, argument: usize, owner: usize) -> c_int {
    AT_EXIT.lock().push(Handler {
        function,
        argument,
        owner,
    });
    0
}

extern "C" fn at_quick_exit(function: usize) -> c_int {
    (AT_QUICK_EXIT.lock()).push(Handler::without_argument(function));
    0
}

extern "C" fn quick_exit(status: c_int) -> ! {
    call_last_first(&AT_QUICK_EXIT, &|_| true);
    os::exit_at_once(status)
}

pub(super) fn symbol(name: &CStr, find: Find<'_>) -> *const c_void {
    match name.to_bytes() {
        b"atexit" => at_exit as *const c_void,
        b"__cxa_atexit" => at_exit_of as *const c_void,
        b"at_quick_exit" => at_quick_exit as *const c_void,
        b"quick_exit" => quick_exit as *const c_void,
        b"napi_module_register" => napi_module_register as *const c_void,
        _ => os::symbol(name, find),
    }
}

#[cfg(unix)]
mod os {
    use super::*;
    use crate::ffi::ffi_body::Bun__FFI__replaceSignalFunction;
    use core::ffi::c_char;
    use core::mem::MaybeUninit;

    unsafe extern "C" {
        #[cfg_attr(target_os = "macos", link_name = "__stdoutp")]
        static stdout: *mut libc::FILE;
        static environ: *mut *mut c_char;
    }

    pub(in super::super) const ENTRY_POINTS: [&[u8]; 1] = [b"main"];

    pub(super) fn prepare(at_exit: extern "C" fn()) {
        // SAFETY: a function without parameters.
        unsafe { libc::atexit(at_exit) };
    }

    pub(super) fn flush_streams() {
        // SAFETY: null stands for all streams.
        unsafe { libc::fflush(core::ptr::null_mut()) };
    }

    pub(in super::super) fn exit(status: c_int) -> ! {
        // SAFETY: ends the process.
        unsafe { libc::exit(status) }
    }

    pub(super) fn exit_at_once(status: c_int) -> ! {
        // SAFETY: as above.
        unsafe { libc::_exit(status) }
    }

    pub(super) fn symbol(name: &CStr, find: Find<'_>) -> *const c_void {
        Bun__FFI__replaceSignalFunction(find(name).cast_mut())
    }

    /// By which the C library begins its messages.
    fn set_name_of_program(path: *mut c_char) {
        #[cfg(target_os = "macos")]
        // SAFETY: a terminated string, which is never freed.
        unsafe {
            libc::setprogname(path);
        }
        #[cfg(target_os = "linux")]
        // SAFETY: as above, and these are pointers to strings.
        unsafe {
            let slash = libc::strrchr(path, b'/'.into());
            let last_part = if slash.is_null() { path } else { slash.add(1) };
            for (variable, value) in [
                (c"program_invocation_name", path),
                (c"program_invocation_short_name", last_part),
            ] {
                let variable = bun_bundler::c::compiler::symbol_of_process(variable)
                    .cast_mut()
                    .cast::<*mut c_char>();
                if let Some(variable) = variable.as_mut() {
                    *variable = value;
                }
            }
        }
    }

    pub(in super::super) fn arguments_for(
        _: &Export,
        name: &[u8],
        arguments: &[Box<[u8]>],
    ) -> Arguments {
        let mut argv: Vec<*mut c_char> = core::iter::once(name)
            .chain(arguments.iter().map(|argument| &**argument))
            .map(|argument| [argument, b"\0"].concat().leak().as_mut_ptr().cast())
            .collect();
        set_name_of_program(argv[0]);
        let argc = argv.len();
        argv.push(core::ptr::null_mut());
        let argv = argv.leak().as_mut_ptr();
        bun_core::asan::ignore_object(argv.cast());
        // SAFETY: the C library keeps it up to date.
        let environment = unsafe { environ };
        let no_strings = argv.wrapping_add(argc);
        [
            argc,
            argv.expose_provenance(),
            environment.expose_provenance(),
            no_strings.expose_provenance(),
        ]
    }

    /// The state in which a C program expects to find its process.
    pub(in super::super) struct Alone(Vec<(c_int, MaybeUninit<libc::sigaction>)>);

    impl Alone {
        pub(in super::super) fn begin() -> Alone {
            let buffer = vec![0u8; libc::BUFSIZ as usize].leak();
            let mode = if bun_sys::isatty(bun_sys::Fd::stdout()) {
                libc::_IOLBF
            } else {
                libc::_IOFBF
            };
            // SAFETY: the buffer is never freed.
            unsafe { libc::setvbuf(stdout, buffer.as_mut_ptr().cast(), mode, buffer.len()) };
            let reset = |signal| {
                let mut before = MaybeUninit::uninit();
                // SAFETY: `before` is writable.
                unsafe {
                    libc::sigaction(signal, core::ptr::null(), before.as_mut_ptr());
                    libc::signal(signal, libc::SIG_DFL);
                }
                (signal, before)
            };
            let signals = bun_core::CRASH_HANDLER_SIGNALS.into_iter();
            Alone(
                signals
                    .chain([libc::SIGPIPE, libc::SIGXFSZ])
                    .map(reset)
                    .collect(),
            )
        }
    }

    impl Drop for Alone {
        fn drop(&mut self) {
            for (signal, before) in &self.0 {
                // SAFETY: `begin` has initialized it.
                unsafe { libc::sigaction(*signal, before.as_ptr(), core::ptr::null_mut()) };
            }
        }
    }
}

#[cfg(windows)]
mod os {
    use super::*;
    use bun_cc_runtime::c_library;
    use bun_sys::windows::kernel32;
    use bun_sys::windows_format::command_line::push_argument;
    use core::sync::atomic::Ordering::Relaxed;

    pub(in super::super) use c_library::{ENTRY_POINTS, exit};
    pub(super) use c_library::{flush_streams, prepare};

    pub(super) extern "C" fn exit_at_once(status: c_int) -> ! {
        bun_core::output::source::stdio::restore();
        c_library::exit_at_once(status)
    }

    pub(super) fn add_callbacks_for_threads(callbacks: &[usize]) {
        static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
        if !callbacks.is_empty() {
            let _lock = ONE_AT_A_TIME.lock();
            // SAFETY: what the program has put in the section for these, and its code is never freed.
            unsafe { c_library::add_callbacks_for_threads(callbacks) };
        }
    }

    extern "C" fn on_exit(function: usize) -> usize {
        at_exit(function);
        function
    }

    pub(super) fn symbol(name: &CStr, find: Find<'_>) -> *const c_void {
        match name.to_bytes() {
            b"_onexit" | b"onexit" => on_exit as *const c_void,
            b"_exit" | b"_Exit" => exit_at_once as *const c_void,
            _ => find(name),
        }
    }

    pub(in super::super) fn arguments_for(
        entry_point: &Export,
        name: &[u8],
        arguments: &[Box<[u8]>],
    ) -> Arguments {
        let mut command_line = Vec::new();
        for argument in core::iter::once(name).chain(arguments.iter().map(|it| &**it)) {
            push_argument(&mut command_line, &bun_paths::OSPath::from(argument));
            command_line.push(b' '.into());
        }
        command_line.pop();
        c_library::arguments_for(&entry_point.name, command_line)
    }

    /// The state in which a C program expects to find its process.
    pub(in super::super) struct Alone {
        had_crash_handler: bool,
    }

    impl Alone {
        pub(in super::super) fn begin() -> Alone {
            super::prepare();
            if !bun_sys::isatty(bun_sys::Fd::stdout()) {
                c_library::buffer_standard_output();
            }
            let handler = bun_core::WINDOWS_SEGFAULT_HANDLE.swap(core::ptr::null_mut(), Relaxed);
            let had_crash_handler = !handler.is_null();
            if had_crash_handler {
                // SAFETY: these are the crash handler's, on which nothing relies to go on.
                unsafe {
                    kernel32::RemoveVectoredExceptionHandler(handler);
                    kernel32::SetUnhandledExceptionFilter(None);
                }
            }
            Alone { had_crash_handler }
        }
    }

    impl Drop for Alone {
        fn drop(&mut self) {
            if self.had_crash_handler {
                bun_crash_handler::init();
            }
        }
    }
}
