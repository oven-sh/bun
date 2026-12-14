//! Bun has a copy of the C library built in. C code has the one that is a part of Windows.
use crate::support::Lookup;
use core::ffi::{CStr, VaList, c_char, c_int, c_void};
use core::mem::MaybeUninit;
use core::ptr::{null, null_mut};
use core::sync::atomic::{AtomicPtr, Ordering::Relaxed};

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetModuleHandleA(name: *const c_char) -> *mut c_void;
    fn GetModuleHandleW(name: *const u16) -> *mut c_void;
    fn LoadLibraryExA(name: *const c_char, reserved: usize, flags: u32) -> *mut c_void;
    fn GetProcAddress(library: *mut c_void, name: *const c_char) -> *const c_void;
    fn WideCharToMultiByte(
        code_page: u32,
        flags: u32,
        from: *const u16,
        units: c_int,
        to: *mut u8,
        bytes: c_int,
        instead: *const c_char,
        is_lossy: *mut c_int,
    ) -> c_int;
    fn RaiseException(code: u32, flags: u32, count: u32, arguments: *const usize);
    fn SetUnhandledExceptionFilter(filter: *mut c_void) -> *mut c_void;
    fn VirtualQuery(address: usize, information: &mut [usize; 6], bytes: usize) -> usize;
    safe fn GetACP() -> u32;
    safe fn GetCommandLineA() -> *mut c_char;
    safe fn GetCommandLineW() -> *mut u16;
}

/// In the order in which they are searched, and loaded when it comes to them.
const LIBRARIES: [&CStr; 16] = [
    c"ucrtbase",
    c"kernel32",
    c"ntdll",
    c"kernelbase",
    c"advapi32",
    c"ws2_32",
    c"user32",
    c"gdi32",
    c"shell32",
    c"ole32",
    c"oleaut32",
    c"comdlg32",
    c"bcrypt",
    c"shlwapi",
    c"winmm",
    c"version",
];

fn library(index: usize) -> *mut c_void {
    const LOAD_LIBRARY_SEARCH_SYSTEM32: u32 = 0x800;
    static LOADED: [AtomicPtr<c_void>; LIBRARIES.len()] =
        [const { AtomicPtr::new(null_mut()) }; LIBRARIES.len()];
    let mut library = LOADED[index].load(Relaxed);
    if library.is_null() {
        // SAFETY: a library of the system.
        library =
            unsafe { LoadLibraryExA(LIBRARIES[index].as_ptr(), 0, LOAD_LIBRARY_SEARCH_SYSTEM32) };
        LOADED[index].store(library, Relaxed);
    }
    library
}

fn executable() -> *mut c_void {
    // SAFETY: that is what null stands for.
    unsafe { GetModuleHandleW(null()) }
}

/// In memory.
pub fn extent_of_executable() -> core::ops::Range<usize> {
    const PLACE_OF_HEADERS: usize = 0x3c;
    const SIZE_OF_IMAGE: usize = 0x50;
    let start = executable().cast::<u8>();
    // SAFETY: the headers are loaded with the module.
    let word = |at: usize| unsafe { start.add(at).cast::<u32>().read_unaligned() } as usize;
    start.addr()..start.addr() + word(word(PLACE_OF_HEADERS) + SIZE_OF_IMAGE)
}

pub fn symbol_of_c_library(name: &CStr) -> *const c_void {
    // SAFETY: a library that stays, and a terminated name.
    unsafe { GetProcAddress(library(0), name.as_ptr()) }
}

/// Of a library that has been loaded.
pub(crate) fn symbol_with_number(library: &[u8], number: u16) -> *const c_void {
    let library = [library, b"\0"].concat();
    // SAFETY: a terminated name, and a number that is too low to be taken for the address of one.
    unsafe {
        match GetModuleHandleA(library.as_ptr().cast()) {
            missing if missing.is_null() => null(),
            library => GetProcAddress(library, core::ptr::without_provenance(number as usize)),
        }
    }
}

/// What the executable exports, and the libraries that programs are linked with as a rule.
pub fn symbol_of_process(name: &CStr) -> *const c_void {
    core::iter::once(executable())
        .chain((0..LIBRARIES.len()).map(library))
        .filter(|it| !it.is_null())
        // SAFETY: a library that stays, and a terminated name.
        .map(|it| unsafe { GetProcAddress(it, name.as_ptr()) })
        .find(|it| !it.is_null())
        .unwrap_or(null())
}

type Text = *const c_char;
type File = *mut c_void;

macro_rules! imported { ($(fn $name:ident($($p:ident: $t:ty),*) -> $result:ty;)*) => {
    $(#[allow(non_snake_case)]
    pub(super) unsafe fn $name($($p: $t),*) -> $result {
        type Function = Option<unsafe extern "C" fn($($t),*) -> $result>;
        static ADDRESS: AtomicPtr<c_void> = AtomicPtr::new(null_mut());
        // SAFETY: null, or a function of this type. The rest is passed on to the caller.
        unsafe {
            if ADDRESS.load(Relaxed).is_null() {
                let name = concat!(stringify!($name), "\0").as_ptr().cast();
                ADDRESS.store(GetProcAddress(library(0), name).cast_mut(), Relaxed);
            }
            let function = core::mem::transmute::<*mut c_void, Function>(ADDRESS.load(Relaxed));
            function.expect("Windows has it")($($p),*)
        }
    })*
} }
imported! {
    fn __acrt_iob_func(number: u32) -> File;
    fn __p___argc() -> *mut c_int;
    fn __p___argv() -> *mut usize;
    fn __p___wargv() -> *mut usize;
    fn __p__acmdln() -> *mut *mut c_char;
    fn __p__wcmdln() -> *mut *mut u16;
    fn __stdio_common_vfprintf(options: u64, to: File, format: Text, locale: usize, list: VaList<'_>) -> c_int;
    fn __stdio_common_vfscanf(options: u64, from: File, format: Text, locale: usize, list: VaList<'_>) -> c_int;
    fn __stdio_common_vsprintf(options: u64, to: Text, size: usize, format: Text, locale: usize, list: VaList<'_>) -> c_int;
    fn __stdio_common_vsscanf(options: u64, from: Text, size: usize, format: Text, locale: usize, list: VaList<'_>) -> c_int;
    fn _configure_narrow_argv(mode: c_int) -> c_int;
    fn _configure_wide_argv(mode: c_int) -> c_int;
    fn _crt_atexit(function: extern "C" fn()) -> c_int;
    fn _exit(status: c_int) -> !;
    fn _get_initial_narrow_environment() -> usize;
    fn _get_initial_wide_environment() -> usize;
    fn _get_narrow_winmain_command_line() -> usize;
    fn _get_stream_buffer_pointers(stream: File, start: &mut *mut *mut u8, next: usize, left: usize) -> c_int;
    fn _get_wide_winmain_command_line() -> usize;
    fn _initialize_narrow_environment() -> c_int;
    fn _initialize_wide_environment() -> c_int;
    fn _lock_file(stream: File) -> ();
    fn _seh_filter_exe(code: u32, pointers: &mut [*mut c_void; 2]) -> c_int;
    fn _set_app_type(kind: c_int) -> ();
    fn _unlock_file(stream: File) -> ();
    fn fflush(stream: File) -> c_int;
    fn setvbuf(stream: File, buffer: *mut u8, mode: c_int, size: usize) -> c_int;
}
mod standard {
    use super::*;
    imported! { fn exit(status: c_int) -> !; }
}

const FULLY_BUFFERED: c_int = 0;
const UNBUFFERED: c_int = 4;
const AS_THEY_ARE: c_int = 1;

/// What the code that starts a program does. What C writes comes in order with what Bun writes.
pub fn prepare(at_exit: extern "C" fn()) {
    const CONSOLE: c_int = 1;
    // SAFETY: none of these asks for anything.
    unsafe {
        _set_app_type(CONSOLE);
        _initialize_narrow_environment();
        if (*__p___argv()) == 0 {
            _configure_narrow_argv(AS_THEY_ARE);
        }
        setvbuf(__acrt_iob_func(1), null_mut(), UNBUFFERED, 0);
        _crt_atexit(at_exit);
    }
}

/// # Safety
/// Each is the address of a `PIMAGE_TLS_CALLBACK` that stays, and nothing else calls this meanwhile.
pub unsafe fn add_callbacks_for_threads(callbacks: &[usize]) {
    // SAFETY: passed on to the caller.
    unsafe { crate::os::add_callbacks_for_threads(callbacks, executable()) };
}

pub fn buffer_standard_output() {
    // SAFETY: the library allocates the buffer.
    unsafe { setvbuf(__acrt_iob_func(1), null_mut(), FULLY_BUFFERED, 4096) };
}

pub fn flush_streams() {
    // SAFETY: null stands for all streams.
    unsafe { fflush(null_mut()) };
}

pub fn exit(status: c_int) -> ! {
    // SAFETY: ends the process.
    unsafe { standard::exit(status) }
}

pub fn exit_at_once(status: c_int) -> ! {
    // SAFETY: as above.
    unsafe { _exit(status) }
}

static NARROW_COMMAND_LINE: AtomicPtr<c_char> = AtomicPtr::new(null_mut());
static WIDE_COMMAND_LINE: AtomicPtr<u16> = AtomicPtr::new(null_mut());

extern "system" fn narrow_command_line() -> *mut c_char {
    let own = NARROW_COMMAND_LINE.load(Relaxed);
    if own.is_null() {
        GetCommandLineA()
    } else {
        own
    }
}

extern "system" fn wide_command_line() -> *mut u16 {
    let own = WIDE_COMMAND_LINE.load(Relaxed);
    if own.is_null() {
        GetCommandLineW()
    } else {
        own
    }
}

/// What it lacks becomes a question mark, not something similar like a quotation mark.
fn in_code_page_of_system(text: &[u16]) -> Vec<u8> {
    const UTF_8: u32 = 65001;
    const WC_NO_BEST_FIT_CHARS: u32 = 0x400;
    let code_page = GetACP();
    let flags = if code_page == UTF_8 {
        0
    } else {
        WC_NO_BEST_FIT_CHARS
    };
    let mut bytes = vec![0; text.len() * 3];
    // SAFETY: both have the lengths that come with them.
    unsafe {
        let (from, units) = (text.as_ptr(), text.len() as c_int);
        let (to, room) = (bytes.as_mut_ptr(), bytes.len() as c_int);
        WideCharToMultiByte(code_page, flags, from, units, to, room, null(), null_mut());
    }
    bytes
}

/// The program finds this command line wherever it looks.
pub fn arguments_for(entry_point: &[u8], mut command_line: Vec<u16>) -> [usize; 4] {
    const SW_SHOWDEFAULT: usize = 10;
    command_line.push(0);
    let narrow = in_code_page_of_system(&command_line).leak().as_mut_ptr();
    let wide = command_line.leak().as_mut_ptr();
    NARROW_COMMAND_LINE.store(narrow.cast(), Relaxed);
    WIDE_COMMAND_LINE.store(wide, Relaxed);
    let instance = executable().expose_provenance();
    // SAFETY: terminated strings, which are never freed.
    unsafe {
        (*__p__acmdln(), *__p__wcmdln()) = (narrow.cast(), wide);
        _configure_narrow_argv(AS_THEY_ARE);
        _configure_wide_argv(AS_THEY_ARE);
        _initialize_narrow_environment();
        _initialize_wide_environment();
        let count = *__p___argc() as usize;
        match entry_point {
            b"main" => [count, *__p___argv(), _get_initial_narrow_environment(), 0],
            b"wmain" => [count, *__p___wargv(), _get_initial_wide_environment(), 0],
            b"WinMain" => [
                instance,
                0,
                _get_narrow_winmain_command_line(),
                SW_SHOWDEFAULT,
            ],
            _ => [
                instance,
                0,
                _get_wide_winmain_command_line(),
                SW_SHOWDEFAULT,
            ],
        }
    }
}

#[repr(C)]
struct ExceptionRecord {
    code: u32,
    flags: u32,
}

unsafe extern "C" {
    fn __C_specific_handler(
        record: &mut ExceptionRecord,
        frame: *mut c_void,
        context: *mut c_void,
        dispatcher: *mut c_void,
    ) -> c_int;
    fn longjmp();
}

/// What no `__except` takes is for the function that `signal` has been given.
unsafe extern "C" fn handler_of_main(
    record: &mut ExceptionRecord,
    frame: *mut c_void,
    context: *mut c_void,
    dispatcher: *mut c_void,
) -> c_int {
    const CONTINUE_EXECUTION: c_int = 0;
    const CONTINUE_SEARCH: c_int = 1;
    const EXCEPTION_UNWIND: u32 = 0x66;
    // SAFETY: the system passes these.
    unsafe {
        let verdict = __C_specific_handler(record, frame, context, dispatcher);
        if verdict != CONTINUE_SEARCH
            || record.flags & EXCEPTION_UNWIND != 0
            || _seh_filter_exe(record.code, &mut [(&raw mut *record).cast(), context]) >= 0
        {
            return verdict;
        }
    }
    CONTINUE_EXECUTION
}

static FILTER: AtomicPtr<c_void> = AtomicPtr::new(null_mut());

unsafe extern "system" fn call_filter(pointers: *mut c_void) -> c_int {
    type Filter = Option<unsafe extern "system" fn(*mut c_void) -> c_int>;
    // SAFETY: what the program has passed for a filter.
    unsafe {
        let filter = core::mem::transmute::<*mut c_void, Filter>(FILTER.load(Relaxed));
        filter.map_or(0, |filter| filter(pointers))
    }
}

/// The system ignores a filter that is not in an executable file.
unsafe extern "system" fn set_filter(filter: *mut c_void) -> *mut c_void {
    let (former, own) = (FILTER.swap(filter, Relaxed), call_filter as *mut c_void);
    // SAFETY: a filter.
    let replaced = unsafe { SetUnhandledExceptionFilter(own) };
    if replaced == own { former } else { replaced }
}

/// The description of the type goes by the start of the program, which the library looks for among the executable files.
unsafe extern "system" fn throw_exception_of_cpp(object: usize, description: usize) {
    const CODE: u32 = 0xe06d_7363;
    const EXCEPTION_NONCONTINUABLE: u32 = 1;
    const VERSION: usize = 0x1993_0520;
    let mut information = [0; 6];
    // SAFETY: both arrays have the sizes that come with them.
    unsafe {
        if description != 0 {
            VirtualQuery(description, &mut information, size_of::<[usize; 6]>());
        }
        let arguments = [VERSION, object, description, information[1]];
        RaiseException(CODE, EXCEPTION_NONCONTINUABLE, 4, arguments.as_ptr());
    }
}

/// The library would write to a stream without a buffer byte by byte.
unsafe extern "C" fn print_in_one_piece(
    options: u64,
    to: File,
    format: Text,
    locale: usize,
    list: VaList<'_>,
) -> c_int {
    const BYTES_OF_STREAM: usize = 88;
    // SAFETY: passed on from the caller. The stream has let go of the buffer before this returns.
    unsafe {
        if to.is_null() {
            return __stdio_common_vfprintf(options, to, format, locale, list);
        }
        _lock_file(to);
        let mut start = null_mut();
        _get_stream_buffer_pointers(to, &mut start, 0, 0);
        let is_unbuffered = (*start).addr().wrapping_sub(to.addr()) < BYTES_OF_STREAM;
        let mut buffer = MaybeUninit::<[u8; 512]>::uninit();
        if is_unbuffered {
            setvbuf(to, buffer.as_mut_ptr().cast(), FULLY_BUFFERED, 512);
        }
        let mut result = __stdio_common_vfprintf(options, to, format, locale, list);
        if is_unbuffered {
            if fflush(to) != 0 {
                result = -1;
            }
            setvbuf(to, null_mut(), UNBUFFERED, 0);
        }
        _unlock_file(to);
        result
    }
}

macro_rules! of_stdio { ($($name:ident $variadic:ident ($($p:ident: $t:ty),*) $list:ident => $body:expr;)*) => {
    $(unsafe extern "C" fn $name($($p: $t,)* $list: VaList<'_>) -> c_int {
        // SAFETY: passed on from the caller.
        unsafe { $body }
    }
    unsafe extern "C" fn $variadic($($p: $t,)* list: ...) -> c_int {
        // SAFETY: as above.
        unsafe { $name($($p,)* list) }
    })*
    fn of_stdio(name: &[u8]) -> *const () {
        $(if name == stringify!($name).as_bytes() { return $name as *const (); })*
        $(if name == stringify!($variadic).as_bytes() { return $variadic as *const (); })*
        null()
    }
} }
const ROUNDS_AS_IS_STANDARD: u64 = 1 << 5;
const COUNTS_AS_IS_STANDARD: u64 = 1 << 1;
of_stdio! {
    vfprintf fprintf (to: File, format: Text) list => print_in_one_piece(ROUNDS_AS_IS_STANDARD, to, format, 0, list);
    vprintf printf (format: Text) list => vfprintf(__acrt_iob_func(1), format, list);
    vsnprintf snprintf (to: Text, size: usize, format: Text) list =>
        __stdio_common_vsprintf(ROUNDS_AS_IS_STANDARD | COUNTS_AS_IS_STANDARD, to, size, format, 0, list).max(-1);
    vsprintf sprintf (to: Text, format: Text) list => vsnprintf(to, usize::MAX, format, list);
    vfscanf fscanf (from: File, format: Text) list => __stdio_common_vfscanf(0, from, format, 0, list);
    vscanf scanf (format: Text) list => vfscanf(__acrt_iob_func(0), format, list);
    vsscanf sscanf (from: Text, format: Text) list => __stdio_common_vsscanf(0, from, usize::MAX, format, 0, list);
}

pub(crate) fn replacement_of(_: Lookup<'_>, name: &[u8]) -> *const () {
    match name {
        b"setjmp" | b"_setjmp" | b"_setjmpex" => crate::cpu::setjmp as *const (),
        b"longjmp" => longjmp as *const (),
        b"__C_specific_handler" => __C_specific_handler as *const (),
        b"_CxxThrowException" => throw_exception_of_cpp as *const (),
        b"__bun_cc_handler_of_main" => handler_of_main as *const (),
        b"__stdio_common_vfprintf" => print_in_one_piece as *const (),
        b"SetUnhandledExceptionFilter" => set_filter as *const (),
        b"__ImageBase" => executable().cast(),
        b"GetCommandLineA" => narrow_command_line as *const (),
        b"GetCommandLineW" => wide_command_line as *const (),
        _ => null(),
    }
}

/// What Microsoft's headers define, or its static libraries, in terms of something that `ucrtbase` has.
pub(crate) fn linked_statically(symbol: Lookup<'_>, name: &[u8]) -> *const () {
    let own = of_stdio(name);
    if !own.is_null() {
        return own;
    }
    macro_rules! functions { ($($f:ident)*) => {{
        unsafe extern "C" { $(fn $f();)* }
        $(if name == stringify!($f).as_bytes() { return $f as *const (); })*
    }} }
    functions!(
        __GSHandlerCheck __GSHandlerCheck_SEH __report_rangecheckfailure __security_check_cookie
        __divti3 __modti3 __udivti3 __umodti3
    );
    #[cfg(target_arch = "aarch64")]
    functions!(__security_pop_cookie __security_push_cookie);
    macro_rules! values { ($($variable:ident: $t:ty),*) => {{
        unsafe extern "C" { $(safe static $variable: $t;)* }
        $(if name == concat!("__bun_cc_value_of", stringify!($variable)).as_bytes() {
            return $variable as usize as *const ();
        })*
    }} }
    values!(__guard_check_icall_fptr: usize, __guard_dispatch_icall_fptr: usize, __security_cookie: usize);
    #[cfg(target_arch = "x86_64")]
    values!(__favor: u32, __isa_available: u32);
    let find = |parts: &[&[u8]]| {
        let name = parts.concat();
        let address = symbol(CStr::from_bytes_with_nul(&name).ok()?);
        (!address.is_null()).then_some(address.cast::<()>())
    };
    let for_double = || {
        let stem = name.strip_suffix(b"l")?;
        find(&[stem, b"f\0"]).and_then(|_| find(&[stem, b"\0"]))
    };
    find(&[b"_", name, b"\0"])
        .or_else(|| find(&[b"_", name, b"64\0"]))
        .or_else(for_double)
        .unwrap_or(null())
}
