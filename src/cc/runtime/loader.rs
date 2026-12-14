//! The loader does not know the program. And looking up the symbols of a function that is compiled late would take from it what `dlerror` has to tell.
use crate::support::Lookup;
use core::cell::Cell;
use core::ffi::{CStr, c_char, c_int, c_void};
use core::sync::atomic::{AtomicUsize, Ordering::Relaxed};

/// Around a text that has been given back to the loader, as the name of a symbol that it does not find.
const MARK: &CStr = c"\"\"\"";

/// Ends with a zero.
fn take_error() -> Option<Vec<u8>> {
    // SAFETY: the error is null or a terminated string, and so is what `strstr` finds in it.
    unsafe {
        let error = libc::dlerror();
        if error.is_null() {
            return None;
        }
        let (all, mark) = (CStr::from_ptr(error).to_bytes(), MARK.count_bytes());
        let start = libc::strstr(error, MARK.as_ptr());
        let end = match start.is_null() {
            true => start,
            false => libc::strstr(start.add(mark), MARK.as_ptr()),
        };
        Some(match end.is_null() {
            true => [all, b"\0"].concat(),
            false => [
                &all[start.addr() + mark - error.addr()..end.addr() - error.addr()],
                b"\0",
            ]
            .concat(),
        })
    }
}

/// The text outlasts lookups.
extern "C" fn dlerror() -> *mut c_char {
    static KEY: std::sync::OnceLock<libc::pthread_key_t> = std::sync::OnceLock::new();
    let Some(error) = take_error() else {
        return core::ptr::null_mut();
    };
    // SAFETY: `key` is writable, the text is terminated, and the values come from `malloc`.
    unsafe {
        let key = *KEY.get_or_init(|| {
            let mut key = 0;
            libc::pthread_key_create(&raw mut key, Some(libc::free));
            key
        });
        let copy = libc::strdup(error.as_ptr().cast());
        libc::free(libc::pthread_getspecific(key));
        libc::pthread_setspecific(key, copy.cast());
        copy
    }
}

pub(crate) struct ErrorKept(Option<Vec<u8>>);

impl ErrorKept {
    pub(crate) fn begin() -> ErrorKept {
        ErrorKept(take_error())
    }
}

impl Drop for ErrorKept {
    fn drop(&mut self) {
        // SAFETY: the name is terminated.
        unsafe {
            libc::dlerror();
            if let Some([text @ .., 0]) = self.0.as_deref() {
                let name = [MARK.to_bytes(), text, MARK.to_bytes_with_nul()].concat();
                libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr().cast());
            }
        }
    }
}

fn of_system(name: &CStr) -> *const c_void {
    // SAFETY: the name is terminated.
    unsafe { libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()) }
}

/// Unless something has taken the place of all of them.
#[cfg(all(target_os = "linux", target_env = "gnu"))]
pub(crate) fn with_version(latest: u64, name: &[u8], version: &[u8]) -> u64 {
    let [name, version] = [name, version].map(|it| [it, b"\0"].concat());
    let library_at = |address: u64| {
        let mut info = core::mem::MaybeUninit::<libc::Dl_info>::zeroed();
        // SAFETY: it is writable, and pointers may be null.
        unsafe {
            libc::dladdr(address as *const c_void, info.as_mut_ptr());
            info.assume_init().dli_fbase
        }
    };
    // SAFETY: both are terminated.
    let found = unsafe {
        libc::dlvsym(
            libc::RTLD_DEFAULT,
            name.as_ptr().cast(),
            version.as_ptr().cast(),
        )
    } as u64;
    match found != 0 && (latest == 0 || library_at(found) == library_at(latest)) {
        true => found,
        false => latest,
    }
}

#[cfg(all(target_os = "linux", not(target_env = "gnu")))]
pub(crate) fn with_version(latest: u64, _: &[u8], _: &[u8]) -> u64 {
    latest
}

const KNOWN_TO_HOST: [&CStr; 8] = [
    c"__cxa_atexit",
    c"at_quick_exit",
    c"atexit",
    c"pthread_sigmask",
    c"quick_exit",
    c"sigaction",
    c"signal",
    c"sigprocmask",
];
static OF_HOST: [AtomicUsize; KNOWN_TO_HOST.len()] = [const { AtomicUsize::new(0) }; _];

fn of_host(name: &CStr) -> Option<*const c_void> {
    let at = KNOWN_TO_HOST.iter().position(|&it| it == name)?;
    Some(OF_HOST[at].load(Relaxed) as *const c_void).filter(|it| !it.is_null())
}

fn stand_in_for(name: &CStr, symbol: Lookup<'_>) -> Option<*const c_void> {
    let symbol = |it: &CStr| of_host(it).unwrap_or_else(|| symbol(it));
    match crate::os::replacement_of(&symbol, name.to_bytes()) {
        own if own.is_null() => of_host(name),
        own => Some(own.cast()),
    }
}

/// Of what has been found in a certain library or version.
fn in_place_of(found: *const c_void, name: &CStr) -> *const c_void {
    if found.is_null() {
        return found;
    }
    let _kept = ErrorKept::begin();
    let usual = |it: &CStr| match of_system(it) {
        none if none.is_null() && it == name => found,
        usual => usual,
    };
    let own = stand_in_for(name, &usual);
    own.filter(|_| usual(name) == found).unwrap_or(found)
}

/// The loader knows neither the program nor its symbols, so that all others come next.
unsafe extern "C" fn dlsym(library: *mut c_void, name: *const c_char) -> *const c_void {
    // SAFETY: passed on from the caller.
    let (found, name) = unsafe {
        let is_certain = ![libc::RTLD_DEFAULT, libc::RTLD_NEXT].contains(&library);
        let found = is_certain.then(|| libc::dlsym(library, name));
        (found, CStr::from_ptr(name))
    };
    match found {
        Some(found) => in_place_of(found, name),
        None => stand_in_for(name, &of_system).unwrap_or_else(|| of_system(name)),
    }
}

#[cfg(target_env = "gnu")]
unsafe extern "C" fn dlvsym(
    library: *mut c_void,
    name: *const c_char,
    version: *const c_char,
) -> *const c_void {
    let is_next = library == libc::RTLD_NEXT;
    let library = if is_next { libc::RTLD_DEFAULT } else { library };
    // SAFETY: passed on from the caller.
    unsafe { in_place_of(libc::dlvsym(library, name, version), CStr::from_ptr(name)) }
}

/// The program counts as a part of the executable.
unsafe extern "C" fn dladdr(address: *const c_void, info: *mut libc::Dl_info) -> c_int {
    // SAFETY: passed on from the caller.
    unsafe {
        let result = libc::dladdr(address, info);
        if result != 0 || !crate::known::belongs_to_program(address.addr()) {
            return result;
        }
        let result = libc::dladdr(dladdr as *const c_void, info);
        ((*info).dli_sname, (*info).dli_saddr) = (core::ptr::null(), core::ptr::null_mut());
        result
    }
}

thread_local! {
    static CALLS_OF_LOADER: Cell<u32> = const { Cell::new(0) };
}

/// While the constructors and destructors of a library run, no other thread can look up symbols.
pub(crate) fn is_held_by_this_thread() -> bool {
    CALLS_OF_LOADER.get() != 0
}

fn holding<R>(call: impl FnOnce() -> R) -> R {
    CALLS_OF_LOADER.update(|it| it + 1);
    let result = call();
    CALLS_OF_LOADER.update(|it| it - 1);
    result
}

unsafe extern "C" fn dlopen(path: *const c_char, mode: c_int) -> *mut c_void {
    // SAFETY: passed on from the caller.
    holding(|| unsafe { libc::dlopen(path, mode) })
}

unsafe extern "C" fn dlclose(library: *mut c_void) -> c_int {
    // SAFETY: as above.
    holding(|| unsafe { libc::dlclose(library) })
}

#[cfg(target_os = "linux")]
mod headers {
    use crate::known::{CHANGES, MOST_PARTS, parts_in_use};
    use core::ffi::{c_int, c_void};
    use core::mem::MaybeUninit;
    use core::sync::atomic::Ordering::SeqCst;
    use libc::{Elf64_Phdr, PF_R, PF_W, PF_X, PT_LOAD, PT_TLS, dl_phdr_info};

    type Visit = unsafe extern "C" fn(*mut dl_phdr_info, usize, *mut c_void) -> c_int;

    unsafe extern "C" {
        #[link_name = "dl_iterate_phdr"]
        fn visit_libraries(visit: Visit, data: *mut c_void) -> c_int;
    }

    /// `place` is an address, and gets the number of the library and the offset if it has it for this thread.
    unsafe extern "C" fn find_copy(it: *mut dl_phdr_info, _: usize, place: *mut c_void) -> c_int {
        // SAFETY: the description comes from the loader, and the rest from the function below.
        let (it, place, headers) = unsafe {
            let headers = core::slice::from_raw_parts((*it).dlpi_phdr, (*it).dlpi_phnum as usize);
            (&*it, &mut *place.cast::<u64>(), headers)
        };
        let offset = place.wrapping_sub(it.dlpi_tls_data as u64);
        let holds = |header: &Elf64_Phdr| header.p_type == PT_TLS && offset < header.p_memsz;
        let is_there = !it.dlpi_tls_data.is_null() && headers.iter().any(holds);
        if is_there {
            *place = (it.dlpi_tls_modid as u64) << 32 | offset;
        }
        is_there as c_int
    }

    pub(super) fn library_and_offset(address: usize) -> Option<u64> {
        let mut place = address as u64;
        // SAFETY: `find_copy` takes such data.
        let is_found = unsafe { visit_libraries(find_copy, (&raw mut place).cast()) } != 0;
        is_found.then_some(place)
    }

    struct Tour {
        visit: Visit,
        data: *mut c_void,
        changes: u64,
        latest: dl_phdr_info,
    }

    unsafe extern "C" fn pass_on(library: *mut dl_phdr_info, _: usize, tour: *mut c_void) -> c_int {
        // SAFETY: the description comes from the loader, and the rest from the function below.
        unsafe {
            let tour = &mut *tour.cast::<Tour>();
            tour.latest = *library;
            tour.latest.dlpi_adds += tour.changes;
            tour.latest.dlpi_subs += tour.changes;
            (tour.visit)(&raw mut tour.latest, size_of::<dl_phdr_info>(), tour.data)
        }
    }

    /// Collectors of garbage find the variables of a program that way.
    pub(super) unsafe extern "C" fn dl_iterate_phdr(visit: Visit, data: *mut c_void) -> c_int {
        let mut tour = Tour {
            visit,
            data,
            changes: CHANGES.load(SeqCst) as u64,
            // SAFETY: numbers and pointers.
            latest: unsafe { MaybeUninit::zeroed().assume_init() },
        };
        // SAFETY: `pass_on` takes such data.
        let mut result = unsafe { visit_libraries(pass_on, (&raw mut tour).cast()) };
        for parts in parts_in_use() {
            // SAFETY: numbers.
            let mut headers: [Elf64_Phdr; MOST_PARTS] =
                unsafe { MaybeUninit::zeroed().assume_init() };
            let used = parts.into_iter().enumerate().filter(|it| !it.1.is_empty());
            let mut count = 0;
            for (header, (i, part)) in headers.iter_mut().zip(used) {
                (header.p_type, header.p_align) = (PT_LOAD, 1);
                header.p_flags = PF_R | if i == 0 { PF_X } else { PF_W };
                (header.p_vaddr, header.p_memsz) = (part.start as u64, part.len() as u64);
                count += 1;
            }
            if result == 0 && count != 0 {
                let mut program = dl_phdr_info {
                    dlpi_addr: 0,
                    dlpi_name: c"".as_ptr(),
                    dlpi_phdr: headers.as_ptr(),
                    dlpi_phnum: count,
                    dlpi_tls_modid: 0,
                    dlpi_tls_data: core::ptr::null_mut(),
                    ..tour.latest
                };
                // SAFETY: passed on from the caller.
                result = unsafe { visit(&raw mut program, size_of::<dl_phdr_info>(), data) };
            }
        }
        result
    }
}

#[cfg(target_os = "linux")]
use core::sync::atomic::Ordering::SeqCst;
#[cfg(target_os = "linux")]
static FIND_COPY: AtomicUsize = AtomicUsize::new(0);

/// `address` is that of the copy of this thread, if the symbol is thread-local.
#[cfg(target_os = "linux")]
pub(crate) fn way_to_copies(address: usize) -> Option<u64> {
    let mut info = core::mem::MaybeUninit::<libc::Dl_info>::zeroed();
    // SAFETY: it is writable, and pointers may be null.
    let is_in_library = unsafe {
        libc::dladdr(address as *const c_void, info.as_mut_ptr());
        info.assume_init().dli_saddr.addr() == address
    };
    // The next question has to wait for those who visit the libraries, and they may be waiting for the compiler.
    if cfg!(target_env = "gnu") && is_in_library {
        return None;
    }
    let way = headers::library_and_offset(address)?;
    let find = of_system(c"__tls_get_addr").addr();
    FIND_COPY.store(find, SeqCst);
    (find != 0).then_some(way)
}

/// # Safety
/// From `way_to_copies`.
#[cfg(target_os = "linux")]
pub(crate) unsafe fn copy_by(way: u64) -> *mut u8 {
    type Find = unsafe extern "C" fn(&[u64; 2]) -> *mut u8;
    // SAFETY: the function of the loader, with the number of a library and an offset.
    unsafe {
        let find = core::mem::transmute::<usize, Find>(FIND_COPY.load(SeqCst));
        find(&[way >> 32, way as u32 as u64])
    }
}

/// `address` is that of a description for the loader, if the symbol is thread-local.
#[cfg(target_os = "macos")]
pub(crate) fn way_to_copies(address: usize) -> Option<u64> {
    unsafe extern "C" {
        fn getsectiondata(
            header: *const c_void,
            segment: *const c_char,
            section: *const c_char,
            size: &mut usize,
        ) -> *const u8;
    }
    let (mut info, mut size) = (core::mem::MaybeUninit::<libc::Dl_info>::uninit(), 0);
    // SAFETY: `dladdr` fills `info` unless it returns zero, and the names are terminated.
    let start = unsafe {
        if libc::dladdr(address as *const c_void, info.as_mut_ptr()) == 0 {
            return None;
        }
        let names = [c"__DATA".as_ptr(), c"__thread_vars".as_ptr()];
        getsectiondata(info.assume_init().dli_fbase, names[0], names[1], &mut size)
    };
    (address.wrapping_sub(start.addr()) < size).then_some(address as u64)
}

/// # Safety
/// From `way_to_copies`.
#[cfg(target_os = "macos")]
pub(crate) unsafe fn copy_by(way: u64) -> *mut u8 {
    type Find = unsafe extern "C" fn(u64) -> *mut u8;
    // SAFETY: the description begins with the function that takes it.
    unsafe { (*(way as *const Find))(way) }
}

pub(crate) fn replacement_of(symbol: Lookup<'_>, name: &[u8]) -> *const () {
    let (original, replacement) = match name {
        b"dladdr" => (c"dladdr", dladdr as *const ()),
        #[cfg(target_env = "gnu")]
        b"dlvsym" => (c"dlvsym", dlvsym as *const ()),
        b"dlclose" => (c"dlclose", dlclose as *const ()),
        b"dlerror" => (c"dlerror", dlerror as *const ()),
        b"dlopen" => (c"dlopen", dlopen as *const ()),
        b"dlsym" => {
            // What only builds has none of its own.
            if of_host(c"quick_exit").is_none() && symbol(c"quick_exit") != of_system(c"quick_exit")
            {
                (OF_HOST.iter().zip(KNOWN_TO_HOST))
                    .for_each(|(kept, name)| kept.store(symbol(name) as usize, Relaxed));
            }
            (c"dlsym", dlsym as *const ())
        }
        #[cfg(target_os = "linux")]
        b"dl_iterate_phdr" => return headers::dl_iterate_phdr as *const (),
        _ => return core::ptr::null(),
    };
    match symbol(original) == of_system(original) {
        true => replacement,
        false => core::ptr::null(),
    }
}
