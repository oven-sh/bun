//! What C code shares with the rest of the process: the arguments, the standard streams, the handlers of faults and the way out.

use bun_bundler::c::compiler::{Find, a_program_has_failed};
use bun_cc::{Export, Interface};
use bun_core::Mutex;
use bun_jsc::JSType;
use core::cell::Cell;
use core::ffi::{CStr, c_int, c_void};
use core::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::Once;

pub(super) use os::{Alone, arguments_for, exit, forget_options};
pub(super) use os::{give_back_descriptors, remember_descriptors};

/// For the parameters of an entry point, each of which is an integer or a pointer.
pub(super) type Arguments = [usize; 4];

#[derive(Copy, Clone)]
struct Handler {
    function: usize,
    argument: usize,
    /// An address in the program with which it ends.
    owner: usize,
    /// They go up in `AT_EXIT`.
    number: usize,
}

impl Handler {
    fn new(function: usize, argument: usize, owner: usize) -> Handler {
        Handler {
            function,
            argument,
            owner,
            number: 0,
        }
    }

    fn without_argument(function: usize) -> Handler {
        Handler::new(function, 0, function)
    }

    /// `exit` calls it in turn with those of libraries.
    fn call_at_exit(mut self) {
        static COUNT: AtomicUsize = AtomicUsize::new(0);
        extern "C" fn call(number: usize) {
            let mut left = AT_EXIT.lock();
            if let Ok(at) = left.binary_search_by_key(&number, |it| it.number) {
                let handler = left.remove(at);
                drop(left);
                handler.call();
            }
        }
        let mut all = AT_EXIT.lock();
        self.number = COUNT.fetch_add(1, Relaxed);
        all.push(self);
        drop(all);
        os::call_at_exit(call, self.number);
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
    pub(super) safe fn Bun__FFI__offsets() -> Offsets;
    fn Bun__FFI__callSlowly();
    fn Bun__FFI__valueOfResult();
    fn Bun__FFI__copyShortText();
}

/// Mirrors `FFIFields` in `src/jsc/bindings/ffi.cpp`.
#[repr(C)]
pub(super) struct Offsets {
    pub(super) js_array_buffer_view_offset_of_length: u32,
    js_array_buffer_view_offset_of_byte_offset: u32,
    pub(super) js_array_buffer_view_offset_of_vector: u32,
    pub(super) js_cell_offset_of_type: u32,
    pub(super) call_frame_argument_count_including_this_slot: u32,
    call_frame_callee_slot: u32,
    js_ffi_function_offset_of_target: u32,
}

pub(super) const MOST_PARAMETERS: usize = 32;

#[bun_core::define_linked(bun_bundler)]
fn __bun_runtime_engine_for_c() -> bun_cc::Engine {
    let offsets = Bun__FFI__offsets();
    bun_cc::Engine {
        slot_of_callee: offsets.call_frame_callee_slot,
        slot_of_count: offsets.call_frame_argument_count_including_this_slot,
        slot_of_arguments: bun_jsc::sizes::BUN_FFI_POINTER_OFFSET_TO_ARGUMENTS_LIST as u32,
        offset_of_type: offsets.js_cell_offset_of_type,
        offset_of_vector: offsets.js_array_buffer_view_offset_of_vector,
        offset_of_target: offsets.js_ffi_function_offset_of_target,
        types_of_views: [JSType::MIN_TYPED_ARRAY.0, JSType::MAX_TYPED_ARRAY.0],
        most_parameters: MOST_PARAMETERS,
    }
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
    if a_program_has_failed() {
        return os::flush_output_at_once();
    }
    call_last_first(&AT_EXIT, &|_| true);
    os::flush_streams();
}

/// Neither Bun nor the C library knows of the other's handlers.
fn prepare() {
    static PREPARED: Once = Once::new();
    PREPARED.call_once(|| {
        os::prepare(Bun__onExit);
        bun_core::Global::add_exit_callback(before_exit);
    });
}

pub(super) fn call_entry_point(function: usize, [a, b, c, d]: Arguments) -> c_int {
    type EntryPoint = extern "C" fn(usize, usize, usize, usize) -> c_int;
    // SAFETY: the address of a C function with at most these parameters.
    unsafe { core::mem::transmute::<usize, EntryPoint>(function)(a, b, c, d) }
}

/// The constructors get the arguments of `main`, if it is to run. Returns what they have registered.
pub(super) fn start(code: &Interface, arguments: Option<Arguments>) -> Vec<NapiModule> {
    prepare();
    let destructors = code.destructors.iter().copied();
    (destructors.map(Handler::without_argument)).for_each(Handler::call_at_exit);
    #[cfg(windows)]
    os::add_callbacks_for_threads(&code.callbacks_for_threads);
    #[cfg(unix)]
    os::forget_error_of_loader();
    let outer = REGISTERED.take();
    let arguments = arguments.unwrap_or_else(os::no_arguments);
    // SAFETY: it is this thread's.
    #[cfg(unix)]
    unsafe {
        *bun_core::ffi::errno_ptr() = 0
    };
    for &constructor in &code.constructors {
        call_entry_point(constructor, arguments);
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
    Handler::without_argument(function).call_at_exit();
    0
}

extern "C" fn at_exit_of(function: usize, argument: usize, owner: usize) -> c_int {
    Handler::new(function, argument, owner).call_at_exit();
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
        b"__bun_cc_call_slowly" => Bun__FFI__callSlowly as *const c_void,
        b"__bun_cc_value_of_result" => Bun__FFI__valueOfResult as *const c_void,
        b"__bun_cc_copy_short_text" => Bun__FFI__copyShortText as *const c_void,
        _ => os::symbol(name, find),
    }
}

#[cfg(unix)]
mod os {
    use super::*;
    use crate::ffi::ffi_body::Bun__FFI__replaceSignalFunction;
    use bun_core::ffi::zeroed;
    use core::ffi::c_char;
    use core::sync::atomic::{AtomicPtr, Ordering::SeqCst};

    unsafe extern "C" {
        #[cfg_attr(target_os = "macos", link_name = "__stdoutp")]
        static stdout: *mut libc::FILE;
        #[cfg_attr(target_os = "macos", link_name = "__stderrp")]
        static stderr: *mut libc::FILE;
        static environ: *mut *mut c_char;
        fn ftrylockfile(stream: *mut libc::FILE) -> c_int;
        fn funlockfile(stream: *mut libc::FILE);
        #[cfg(target_os = "linux")]
        safe fn bun_remember_inherited_file_descriptors();
        safe fn bun_give_back_file_descriptors();
        safe fn __cxa_atexit(call: extern "C" fn(usize), argument: usize, owner: usize) -> c_int;
    }

    pub(super) fn call_at_exit(call: extern "C" fn(usize), argument: usize) {
        __cxa_atexit(call, argument, 0);
    }

    /// A program may put anything in their place.
    static OUTPUT: [AtomicPtr<libc::FILE>; 2] =
        [const { AtomicPtr::new(core::ptr::null_mut()) }; 2];

    pub(super) fn prepare(at_exit: extern "C" fn()) {
        // SAFETY: pointers, and a function without parameters.
        unsafe {
            OUTPUT[0].store(stdout, SeqCst);
            OUTPUT[1].store(stderr, SeqCst);
            libc::atexit(at_exit);
        }
    }

    /// Bun has looked for symbols that may be missing.
    pub(super) fn forget_error_of_loader() {
        thread_local! { static IS_DONE: core::cell::Cell<bool> = const { core::cell::Cell::new(false) }; }
        if !IS_DONE.replace(true) {
            // SAFETY: no parameters.
            unsafe { libc::dlerror() };
        }
    }

    /// What `getopt` has seen of a former program.
    pub(in super::super) fn forget_options() {
        unsafe extern "C" {
            static mut optind: c_int;
            static mut opterr: c_int;
            #[cfg(target_os = "macos")]
            static mut optreset: c_int;
        }
        // SAFETY: numbers, which no other thread has a use for.
        unsafe {
            #[cfg(target_os = "macos")]
            (optreset = 1);
            (optind, opterr) = (1, 1);
        }
    }

    #[cfg(not(target_env = "musl"))]
    type Visit = unsafe extern "C" fn(*mut libc::FILE) -> c_int;

    #[cfg(target_env = "gnu")]
    mod streams {
        use super::*;

        unsafe extern "C" {
            safe fn _IO_list_lock();
            fn _IO_list_unlock();
            safe fn _IO_iter_begin() -> *mut libc::FILE;
            fn _IO_iter_next(stream: *mut libc::FILE) -> *mut libc::FILE;
            fn __freading(stream: *mut libc::FILE) -> c_int;
            fn __fwritable(stream: *mut libc::FILE) -> c_int;
            fn __fsetlocking(stream: *mut libc::FILE, kind: c_int) -> c_int;
        }

        pub(super) fn visit_all(visit: Visit) -> c_int {
            _IO_list_lock();
            let (mut stream, mut result) = (_IO_iter_begin(), 0);
            // SAFETY: what is in the list is open for as long as the lock is held.
            unsafe {
                while !stream.is_null() {
                    result |= visit(stream);
                    stream = _IO_iter_next(stream);
                }
                _IO_list_unlock();
            }
            result
        }

        pub(super) unsafe fn is_for_input(stream: *mut libc::FILE) -> bool {
            const QUERY: c_int = 0;
            const INTERNAL: c_int = 1;
            // SAFETY: it is open. The others may have no lock.
            unsafe { __fsetlocking(stream, QUERY) == INTERNAL && __fwritable(stream) == 0 }
        }

        pub(super) unsafe fn is_being_read(stream: *mut libc::FILE) -> bool {
            // SAFETY: it is open.
            unsafe { __freading(stream) != 0 }
        }
    }

    #[cfg(target_os = "macos")]
    mod streams {
        use super::*;

        unsafe extern "C" {
            #[link_name = "_fwalk"]
            pub(super) safe fn visit_all(visit: Visit) -> c_int;
        }

        const IS_BEING_READ: i16 = 4;
        const GOES_BOTH_WAYS: i16 = 16;

        unsafe fn flags(stream: *mut libc::FILE) -> i16 {
            /// The start of `FILE` in `stdio.h`.
            #[repr(C)]
            struct Stream(*mut u8, c_int, c_int, i16);
            // SAFETY: it stays, also once it is closed.
            unsafe { stream.cast::<Stream>().read_volatile().3 }
        }

        pub(super) unsafe fn is_for_input(stream: *mut libc::FILE) -> bool {
            // SAFETY: passed on from the caller.
            unsafe { flags(stream) & (IS_BEING_READ | GOES_BOTH_WAYS) == IS_BEING_READ }
        }

        pub(super) unsafe fn is_being_read(stream: *mut libc::FILE) -> bool {
            // SAFETY: as above.
            unsafe { flags(stream) & IS_BEING_READ != 0 }
        }
    }

    /// `fflush` of all would wait for a thread that waits for input, for it holds the stream.
    #[cfg(not(target_env = "musl"))]
    pub(super) fn flush_streams() {
        unsafe extern "C" fn is_held_for_input(stream: *mut libc::FILE) -> c_int {
            // SAFETY: it is open.
            unsafe {
                if !streams::is_for_input(stream) {
                    return 0;
                }
                let is_held = ftrylockfile(stream) != 0;
                if !is_held {
                    funlockfile(stream);
                }
                is_held.into()
            }
        }
        unsafe extern "C" fn flush(stream: *mut libc::FILE) -> c_int {
            // SAFETY: as above.
            unsafe {
                match streams::is_being_read(stream) {
                    true => 0,
                    false => libc::fflush(stream),
                }
            }
        }
        if streams::visit_all(is_held_for_input) == 0 {
            // SAFETY: null stands for all streams.
            unsafe { libc::fflush(core::ptr::null_mut()) };
        } else {
            let _with_the_list = bun_cc_runtime::NotCancelled::begin();
            streams::visit_all(flush);
        }
    }

    #[cfg(target_env = "musl")]
    pub(super) fn flush_streams() {
        // SAFETY: null stands for all streams.
        unsafe { libc::fflush(core::ptr::null_mut()) };
    }

    /// Unless another thread is at it.
    pub(super) fn flush_output_at_once() {
        for stream in OUTPUT.iter().map(|it| it.load(SeqCst)) {
            // SAFETY: those of the C library stay.
            unsafe {
                if ftrylockfile(stream) == 0 {
                    libc::fflush(stream);
                    funlockfile(stream);
                }
            }
        }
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
        #[cfg(target_env = "gnu")]
        if let Some(function) = of_debugging_allocator(name) {
            return function;
        }
        Bun__FFI__replaceSignalFunction(find(name).cast_mut())
    }

    /// `dlsym` does not see what a preloaded `libc_malloc_debug.so` defines, with which the C library itself allocates.
    #[cfg(target_env = "gnu")]
    fn of_debugging_allocator(name: &CStr) -> Option<*const c_void> {
        use bun_bundler::c::compiler::symbol_of_process;
        static LIBRARY: std::sync::OnceLock<Option<usize>> = std::sync::OnceLock::new();
        let library_of = |address: *const c_void| {
            let mut info = core::mem::MaybeUninit::uninit();
            // SAFETY: it fills `info` unless it returns zero.
            (unsafe { libc::dladdr(address, info.as_mut_ptr()) } != 0)
                // SAFETY: as above.
                .then(|| unsafe { info.assume_init() }.dli_fbase.addr())
        };
        let in_versions = |name: &CStr| {
            let versions = [c"2.2.5", c"2.10", c"2.16", c"2.17", c"2.33"];
            versions.map(|it| {
                let version = [b"GLIBC_", it.to_bytes_with_nul()].concat();
                // SAFETY: terminated strings.
                unsafe { libc::dlvsym(libc::RTLD_DEFAULT, name.as_ptr(), version.as_ptr().cast()) }
                    .cast_const()
            })
        };
        let library = (*LIBRARY.get_or_init(|| {
            let ordinary = symbol_of_process(c"__libc_malloc");
            let mut others = in_versions(c"malloc").into_iter();
            let other = others.find(|&it| !it.is_null() && it != ordinary)?;
            library_of(other).filter(|_| symbol_of_process(c"malloc") == ordinary)
        }))?;
        let mut all = in_versions(name).into_iter();
        all.find(|&it| library_of(it) == Some(library))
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

    /// What is written there is what `ps` shows.
    fn as_the_system_has_them<'a>(
        count: usize,
        arguments: impl Iterator<Item = &'a [u8]>,
    ) -> Option<*mut *mut c_char> {
        let all = bun_core::util::raw_os_argv()?;
        let last = &all[all.len().checked_sub(count)?..];
        let given = last.iter().map(|it| it.to_cstr().to_bytes());
        given.eq(arguments).then(|| last.as_ptr().cast_mut().cast())
    }

    /// The environment and what else the system has put there, for those who look for it from `argv` on.
    fn behind_arguments() -> Vec<*mut c_char> {
        let Some(all) = bun_core::util::raw_os_argv() else {
            return vec![core::ptr::null_mut(); 3];
        };
        let first = all.as_ptr_range().end.cast::<*mut c_char>().wrapping_add(1);
        // SAFETY: two lists follow the arguments. Each ends with null, and on Linux the second one has pairs.
        unsafe {
            let end_from = |start: usize, step: usize| {
                let mut places = (start..).step_by(step);
                places
                    .find(|&it| (*first.add(it)).is_null())
                    .unwrap_or(start)
                    + step
            };
            let len = end_from(end_from(0, 1), 1 + cfg!(target_os = "linux") as usize);
            core::slice::from_raw_parts(first, len).to_vec()
        }
    }

    pub(in super::super) fn remember_descriptors() {
        #[cfg(target_os = "linux")]
        bun_remember_inherited_file_descriptors();
    }

    pub(in super::super) fn give_back_descriptors() {
        bun_give_back_file_descriptors();
    }

    pub(in super::super) fn arguments_for(
        _: &Export,
        name: &[u8],
        arguments: &[Box<[u8]>],
    ) -> Arguments {
        let all = || core::iter::once(name).chain(arguments.iter().map(|it| &**it));
        let argc = arguments.len() + 1;
        let argv = as_the_system_has_them(argc, all()).unwrap_or_else(|| {
            // Some take it that one follows the other.
            let terminated = all().flat_map(|it| [it, b"\0"]);
            let mut next = terminated.collect::<Vec<_>>().concat().leak().as_mut_ptr();
            let pointers = all().map(|it| {
                let behind = next.wrapping_add(it.len() + 1);
                core::mem::replace(&mut next, behind).cast::<c_char>()
            });
            let end = core::iter::once(core::ptr::null_mut());
            let argv: Vec<_> = pointers.chain(end).chain(behind_arguments()).collect();
            let argv = argv.leak().as_mut_ptr();
            bun_core::asan::ignore_object(argv.cast());
            argv
        });
        // SAFETY: there is at least the name.
        set_name_of_program(unsafe { *argv });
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

    pub(super) fn no_arguments() -> Arguments {
        static NO_STRINGS: usize = 0;
        let no_strings = (&raw const NO_STRINGS).expose_provenance();
        // SAFETY: as above.
        let environment = unsafe { environ };
        [0, no_strings, environment.expose_provenance(), no_strings]
    }

    /// The state in which a C program expects to find its process.
    pub(in super::super) struct Alone {
        actions: Vec<(c_int, libc::sigaction)>,
        stack_for_signals: libc::stack_t,
    }

    impl Alone {
        pub(in super::super) fn begin() -> Alone {
            // The variable is from `stdbuf`.
            let mode = match bun_core::env_var::_STDBUF_O::get() {
                Some(b"0") => libc::_IONBF,
                Some(b"L") => libc::_IOLBF,
                None if bun_sys::isatty(bun_sys::Fd::stdout()) => libc::_IOLBF,
                _ => libc::_IOFBF,
            };
            if mode != libc::_IONBF {
                let buffer = vec![0u8; libc::BUFSIZ as usize].leak();
                // SAFETY: the buffer is never freed.
                unsafe { libc::setvbuf(stdout, buffer.as_mut_ptr().cast(), mode, buffer.len()) };
            }
            const IGNORED_BY_BUN: [c_int; 2] = [libc::SIGPIPE, libc::SIGXFSZ];
            let ignored = bun_core::SIGNALS_IGNORED_BY_PARENT.load(Relaxed);
            let reset = |signal| {
                let (mut before, mut inherited): (libc::sigaction, libc::sigaction) =
                    (zeroed(), zeroed());
                // SAFETY: `before` is writable.
                unsafe { libc::sigaction(signal, core::ptr::null(), &raw mut before) };
                let is_untouched =
                    before.sa_sigaction == libc::SIG_IGN && !IGNORED_BY_BUN.contains(&signal);
                if is_untouched || (ignored >> signal) & 1 != 0 {
                    inherited.sa_sigaction = libc::SIG_IGN;
                }
                // SAFETY: it names no handler.
                unsafe { libc::sigaction(signal, &raw const inherited, core::ptr::null_mut()) };
                (signal, before)
            };
            let signals = bun_core::CRASH_HANDLER_SIGNALS.into_iter();
            let signals = signals.chain(IGNORED_BY_BUN).chain([libc::SIGSYS]);
            let none = libc::stack_t {
                ss_sp: core::ptr::null_mut(),
                ss_flags: libc::SS_DISABLE,
                ss_size: libc::MINSIGSTKSZ,
            };
            let mut stack_for_signals = none;
            // SAFETY: as above.
            unsafe { libc::sigaltstack(&raw const none, &raw mut stack_for_signals) };
            Alone {
                actions: signals.map(reset).collect(),
                stack_for_signals,
            }
        }
    }

    impl Drop for Alone {
        fn drop(&mut self) {
            // SAFETY: as the system has told them.
            unsafe {
                libc::sigaltstack(&raw const self.stack_for_signals, core::ptr::null_mut());
                for (signal, before) in &self.actions {
                    libc::sigaction(*signal, before, core::ptr::null_mut());
                }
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

    pub(in super::super) use c_library::exit;
    pub(super) use c_library::{flush_streams, flush_streams as flush_output_at_once, prepare};

    pub(super) extern "C" fn exit_at_once(status: c_int) -> ! {
        bun_core::output::source::stdio::restore();
        c_library::exit_at_once(status)
    }

    /// The handlers of a library wait until it is unloaded.
    pub(super) fn call_at_exit(_: extern "C" fn(usize), _: usize) {}

    pub(super) fn no_arguments() -> Arguments {
        [0; 4]
    }

    pub(in super::super) fn forget_options() {}

    pub(in super::super) fn remember_descriptors() {}

    pub(in super::super) fn give_back_descriptors() {}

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
