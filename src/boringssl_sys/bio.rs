//! Memory for what BoringSSL encodes or prints, and passphrases for what it decrypts.

use core::ffi::{c_char, c_int, c_long, c_void};
use core::ptr::{NonNull, null, null_mut};

use bun_core::{CStrRef, RacyBytes};

use crate::boringssl::BIO_free;
use crate::{
    BIO, BIO_METHOD, BIO_new, MarkPopErrorOnReturn, MemBio, OpensslBytes, PEM_bytes_read_bio,
    pem_password_cb,
};

unsafe extern "C" {
    safe fn BIO_s_mem() -> &'static BIO_METHOD;
    fn BIO_mem_contents(bio: *const BIO, out: &mut *const u8, out_len: &mut usize) -> c_int;
    fn BIO_write_all(bio: *mut BIO, data: *const c_void, len: usize) -> c_int;
}

/// What BoringSSL has written. It is zeroed before it is freed.
pub struct BioBytes(NonNull<BIO>);

impl BioBytes {
    pub fn new() -> Option<Self> {
        BIO_new(BIO_s_mem()).map(Self)
    }

    /// `None` unless `write` returns `true`.
    pub(crate) fn collect(write: impl FnOnce(*mut BIO) -> bool) -> Option<Self> {
        let mut this = Self::new()?;
        write(this.as_mut_ptr()).then_some(this)
    }

    pub(crate) fn as_mut_ptr(&mut self) -> *mut BIO {
        self.0.as_ptr()
    }

    pub fn append(&mut self, bytes: &[u8]) -> Option<()> {
        // SAFETY: BoringSSL copies `bytes.len()` bytes.
        let ok = unsafe { BIO_write_all(self.as_mut_ptr(), bytes.as_ptr().cast(), bytes.len()) };
        (ok == 1).then_some(())
    }
}

impl core::ops::Deref for BioBytes {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        let (mut bytes, mut len) = (null(), 0);
        // SAFETY: the `BIO` owns the bytes, and writing to it takes `&mut self`.
        unsafe {
            BIO_mem_contents(self.0.as_ptr(), &mut bytes, &mut len);
            bun_core::ffi::slice(bytes, len)
        }
    }
}

impl Drop for BioBytes {
    fn drop(&mut self) {
        // SAFETY: nothing else has the pointer.
        unsafe { BIO_free(self.0.as_ptr()) };
    }
}

unsafe extern "C" fn copy_passphrase(
    buf: *mut c_char,
    size: c_int,
    _: c_int,
    passphrase: *mut c_void,
) -> c_int {
    // SAFETY: `with_passphrase` gives out this function with such a pointer.
    let passphrase = unsafe { *passphrase.cast::<Option<&[u8]>>() };
    let fits = |passphrase: &&[u8]| passphrase.len() <= size.max(0) as usize;
    let Some(passphrase) = passphrase.filter(fits) else {
        return -1;
    };
    // SAFETY: `buf` has room for `size` bytes.
    unsafe { core::ptr::copy_nonoverlapping(passphrase.as_ptr(), buf.cast(), passphrase.len()) };
    passphrase.len() as c_int
}

/// The arguments of `read` belong together, and are not to be kept.
pub(crate) fn with_passphrase<R>(
    mut passphrase: Option<&[u8]>,
    read: impl FnOnce(pem_password_cb, *mut c_void) -> R,
) -> R {
    read(copy_passphrase, (&raw mut passphrase).cast())
}

/// Parses the payload of the first block of that name. If there is none, the error queue stays as it is.
pub fn parse_pem<T>(
    pem: RacyBytes<'_>,
    name: CStrRef<'_>,
    parse: impl FnOnce(&[u8]) -> Option<T>,
) -> Option<T> {
    let bio = MemBio::new(pem)?;
    let (mut der, mut len): (_, c_long) = (null_mut(), 0);
    let errors = MarkPopErrorOnReturn::enter();
    // SAFETY: it allocates `len` bytes, or leaves `der` as it is.
    let (found, der) = with_passphrase(None, |cb, user| unsafe {
        let (name, bio, cb) = (name.as_ptr(), bio.as_ptr(), Some(cb));
        let found = PEM_bytes_read_bio(&raw mut der, &raw mut len, null_mut(), name, bio, cb, user);
        (found == 1, OpensslBytes::from_raw(der, len as usize))
    });
    drop(errors);
    found.then(|| parse(der.as_deref().unwrap_or_default()))?
}
