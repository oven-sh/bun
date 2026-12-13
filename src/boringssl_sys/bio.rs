//! Memory BIOs and PEM passphrases.

use core::ffi::{c_char, c_int, c_long, c_void};
use core::ptr::{NonNull, null, null_mut};

use bun_core::{CStrRef, RacyBytes};

use crate::boringssl::BIO_free;
use crate::{
    BIO, BIO_METHOD, BIO_new, EVP_CIPHER, MarkPopErrorOnReturn, MemBio, OpensslBytes,
    PEM_bytes_read_bio, pem_password_cb,
};

type ReadFn<T, R> = unsafe extern "C" fn(*mut BIO, *mut *mut T, pem_password_cb, *mut c_void) -> R;
type WritePrivateKeyFn<T> = unsafe extern "C" fn(
    &BIO,
    &T,
    Option<&'static EVP_CIPHER>,
    *const u8,
    c_int,
    Option<pem_password_cb>,
    *mut c_void,
) -> c_int;

unsafe extern "C" {
    safe fn BIO_s_mem() -> &'static BIO_METHOD;
    fn BIO_mem_contents(bio: *const BIO, out: &mut *const u8, out_len: &mut usize) -> c_int;
    fn BIO_write_all(bio: *mut BIO, data: *const c_void, len: usize) -> c_int;
}

/// A memory BIO that is zeroed before it is freed.
pub struct BioBytes(NonNull<BIO>);

impl BioBytes {
    pub fn new() -> Option<Self> {
        BIO_new(BIO_s_mem()).map(Self)
    }

    /// `None` unless `write` returns `true`.
    pub(crate) fn new_with(write: impl FnOnce(&BIO) -> bool) -> Option<Self> {
        let this = Self::new()?;
        // SAFETY: it is alive, and nothing borrows the bytes yet.
        write(unsafe { this.0.as_ref() }).then_some(this)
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

#[derive(Clone, Copy)]
pub enum Asn1Format {
    Der,
    Pem,
}

#[derive(Clone, Copy)]
pub struct KeyEncryption<'a> {
    pub cipher: &'static EVP_CIPHER,
    pub passphrase: &'a [u8],
}

pub(crate) fn write_bio<T>(value: &T, write: extern "C" fn(&BIO, &T) -> c_int) -> Option<BioBytes> {
    BioBytes::new_with(|bio| write(bio, value) == 1)
}

/// SAFETY: `write` takes its arguments as `PEM_write_bio_PrivateKey` does.
pub(crate) unsafe fn write_private_key<T>(
    key: &T,
    encryption: Option<KeyEncryption<'_>>,
    write: WritePrivateKeyFn<T>,
) -> Option<BioBytes> {
    let (cipher, passphrase) = encryption.map(|it| (it.cipher, it.passphrase)).unzip();
    let passphrase = passphrase.unwrap_or_default();
    let pass = passphrase.as_ptr();
    let len = c_int::try_from(passphrase.len()).ok()?;
    // SAFETY: it writes to `bio`, and reads `len` bytes of the passphrase.
    BioBytes::new_with(|bio| unsafe { write(bio, key, cipher, pass, len, None, null_mut()) == 1 })
}

unsafe extern "C" fn password_callback(
    buf: *mut c_char,
    size: c_int,
    _: c_int,
    passphrase: *mut c_void,
) -> c_int {
    // SAFETY: it points to the argument of `with_passphrase`, which is alive while `read` runs.
    let passphrase = unsafe { *passphrase.cast::<Option<&[u8]>>() };
    let fits = |passphrase: &&[u8]| passphrase.len() <= size.max(0) as usize;
    let Some(passphrase) = passphrase.filter(fits) else {
        return -1;
    };
    // SAFETY: `buf` has room for `size` bytes.
    unsafe { core::ptr::copy_nonoverlapping(passphrase.as_ptr(), buf.cast(), passphrase.len()) };
    passphrase.len() as c_int
}

/// `read` gets a password callback and its userdata, valid only during the call.
fn with_passphrase<R>(
    mut passphrase: Option<&[u8]>,
    read: impl FnOnce(pem_password_cb, *mut c_void) -> R,
) -> R {
    read(password_callback, (&raw mut passphrase).cast())
}

/// SAFETY: `read` takes its arguments as `PEM_read_bio_PrivateKey` does, and `R` is an `Option` of what owns its result.
pub(crate) unsafe fn read_with_passphrase<T, R>(
    bio: &MemBio<'_>,
    passphrase: Option<&[u8]>,
    read: ReadFn<T, R>,
) -> R {
    // SAFETY: it reads from `bio`, and keeps nothing.
    with_passphrase(passphrase, |cb, userdata| unsafe {
        read(bio.as_ptr(), null_mut(), cb, userdata)
    })
}

/// Parses the payload of the first `name` block. If there is none, the error queue is left alone.
pub fn parse_pem<T>(
    pem: RacyBytes<'_>,
    name: CStrRef<'_>,
    parse: impl FnOnce(&[u8]) -> Option<T>,
) -> Option<T> {
    let bio = MemBio::new(pem)?;
    let (mut der, mut len): (_, c_long) = (null_mut(), 0);
    let mark = MarkPopErrorOnReturn::new();
    // SAFETY: it allocates `len` bytes, or leaves `der` as it is.
    let (found, der) = with_passphrase(None, |cb, userdata| unsafe {
        let (name, bio, cb) = (name.as_ptr(), bio.as_ptr(), Some(cb));
        let found = PEM_bytes_read_bio(
            &raw mut der,
            &raw mut len,
            null_mut(),
            name,
            bio,
            cb,
            userdata,
        );
        (found == 1, OpensslBytes::from_raw(der, len as usize))
    });
    drop(mark);
    found.then(|| parse(der.as_deref().unwrap_or_default()))?
}
