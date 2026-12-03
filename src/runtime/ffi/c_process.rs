//! What C code shares with the rest of the process: the arguments, the standard streams, the handlers of faults and the way out.

use bun_bundler::c::compiler::Find;
use bun_cc::Interface;
use bun_core::Mutex;
use core::ffi::{CStr, c_int, c_void};
use std::sync::Once;

pub(super) use os::{Alone, ENTRY_POINTS, arguments_for, exit};

/// For the parameters of an entry point, each of which is an integer or a pointer.
pub(super) type Arguments = [usize; 4];

static AT_EXIT: Mutex<Vec<usize>> = Mutex::new(Vec::new());
static AT_QUICK_EXIT: Mutex<Vec<usize>> = Mutex::new(Vec::new());

unsafe extern "C" {
    safe fn Bun__onExit();
}

pub(super) fn call(function: usize) {
    // SAFETY: the address of a C function without parameters, whose code is never freed.
    unsafe { core::mem::transmute::<usize, extern "C" fn()>(function)() }
}

fn call_last_first(functions: &Mutex<Vec<usize>>) {
    loop {
        let Some(function) = functions.lock().pop() else {
            break;
        };
        call(function);
    }
}

pub(super) extern "C" fn before_exit() {
    call_last_first(&AT_EXIT);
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

pub(super) fn prepare_for(code: &Interface) {
    prepare();
    AT_EXIT.lock().extend_from_slice(&code.destructors);
    #[cfg(windows)]
    os::add_callbacks_for_threads(&code.callbacks_for_threads);
}

extern "C" fn at_exit(function: usize) -> c_int {
    AT_EXIT.lock().push(function);
    0
}

extern "C" fn at_quick_exit(function: usize) -> c_int {
    AT_QUICK_EXIT.lock().push(function);
    0
}

extern "C" fn quick_exit(status: c_int) -> ! {
    call_last_first(&AT_QUICK_EXIT);
    os::exit_at_once(status)
}

pub(super) fn symbol(name: &CStr, find: Find<'_>) -> *const c_void {
    match name.to_bytes() {
        b"atexit" => at_exit as *const c_void,
        b"at_quick_exit" => at_quick_exit as *const c_void,
        b"quick_exit" => quick_exit as *const c_void,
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
        _: &[u8],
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
        entry_point: &[u8],
        name: &[u8],
        arguments: &[Box<[u8]>],
    ) -> Arguments {
        let mut command_line = Vec::new();
        for argument in core::iter::once(name).chain(arguments.iter().map(|it| &**it)) {
            push_argument(&mut command_line, &bun_paths::OSPath::from(argument));
            command_line.push(b' '.into());
        }
        command_line.pop();
        c_library::arguments_for(entry_point, command_line)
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
