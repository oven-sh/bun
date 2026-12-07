//! What `dlerror` has to tell. Looking up the symbols of a function that is compiled late would take that from the program.
use crate::support::Lookup;
use core::ffi::{CStr, c_char, c_void};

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

/// The loader knows neither the program nor its symbols, so that all others come next.
unsafe extern "C" fn dlsym(library: *mut c_void, name: *const c_char) -> *const c_void {
    if ![libc::RTLD_DEFAULT, libc::RTLD_NEXT].contains(&library) {
        // SAFETY: passed on from the caller.
        return unsafe { libc::dlsym(library, name) };
    }
    // SAFETY: as above.
    let name = unsafe { CStr::from_ptr(name) };
    match crate::os::replacement_of(&of_system, name.to_bytes()) {
        own if own.is_null() => of_system(name),
        own => own.cast(),
    }
}

pub(crate) fn replacement_of(symbol: Lookup<'_>, name: &[u8]) -> *const () {
    let (original, replacement) = match name {
        b"dlerror" => (c"dlerror", dlerror as *const ()),
        b"dlsym" => (c"dlsym", dlsym as *const ()),
        _ => return core::ptr::null(),
    };
    match symbol(original) == of_system(original) {
        true => replacement,
        false => core::ptr::null(),
    }
}
