//! PEM, and the passphrases of encrypted keys.

use core::ffi::{c_char, c_int, c_long, c_void};
use core::ptr::null_mut;

use bun_core::{CStrRef, RacyBytes, SensitiveBytes};

use crate::{
    BIO, BioBytes, EVP_CIPHER, MarkPopErrorOnReturn, MemBio, OpensslBytes, PEM_bytes_read_bio,
    pem_password_cb,
};

type ReadWithPassphraseFn<T, R> =
    unsafe extern "C" fn(*mut BIO, *mut *mut T, pem_password_cb, *mut c_void) -> R;
type WritePrivateKeyFn<T> = unsafe extern "C" fn(
    &BIO,
    &T,
    Option<&'static EVP_CIPHER>,
    *const u8,
    c_int,
    Option<pem_password_cb>,
    *mut c_void,
) -> c_int;

#[derive(Clone, Copy)]
pub enum DerOrPem {
    Der,
    Pem,
}

pub struct KeyEncryption {
    pub cipher: &'static EVP_CIPHER,
    pub passphrase: SensitiveBytes,
}

/// SAFETY: `write` takes its arguments as `PEM_write_bio_PrivateKey` does.
pub(crate) unsafe fn write_private_key<T>(
    key: &T,
    encryption: Option<&KeyEncryption>,
    write: WritePrivateKeyFn<T>,
) -> Option<BioBytes> {
    let (cipher, passphrase) = encryption.map(|it| (it.cipher, &*it.passphrase)).unzip();
    let passphrase = passphrase.unwrap_or_default();
    let pass = passphrase.as_ptr();
    let len = c_int::try_from(passphrase.len()).ok()?;
    // SAFETY: it writes to `bio`, and reads `len` bytes of the passphrase.
    BioBytes::try_new_with(|bio| unsafe {
        write(bio, key, cipher, pass, len, None, null_mut()) == 1
    })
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
pub(crate) fn with_passphrase<R>(
    mut passphrase: Option<&[u8]>,
    read: impl FnOnce(pem_password_cb, *mut c_void) -> R,
) -> R {
    read(password_callback, (&raw mut passphrase).cast())
}

/// SAFETY: `read` takes its arguments as `PEM_read_bio_PrivateKey` does, and `R` owns its result.
pub(crate) unsafe fn read_with_passphrase<T, R>(
    data: RacyBytes<'_>,
    passphrase: Option<&[u8]>,
    read: ReadWithPassphraseFn<T, Option<R>>,
) -> Option<R> {
    let bio = MemBio::new(data)?;
    // SAFETY: it reads from `bio`, and keeps nothing.
    with_passphrase(passphrase, |cb, userdata| unsafe {
        read(bio.as_ptr(), null_mut(), cb, userdata)
    })
}

/// Parses the payload of the first `expected_name` block. If there is none, the error queue is left alone.
pub fn parse_pem<T>(
    pem: RacyBytes<'_>,
    expected_name: CStrRef<'_>,
    parse: impl FnOnce(&[u8]) -> Option<T>,
) -> Option<T> {
    let bio = MemBio::new(pem)?;
    let (mut der, mut len): (_, c_long) = (null_mut(), 0);
    let mark = MarkPopErrorOnReturn::new();
    // SAFETY: it allocates `len` bytes, or leaves `der` as it is.
    let (found, der) = with_passphrase(None, |cb, userdata| unsafe {
        let found = PEM_bytes_read_bio(
            &raw mut der,
            &raw mut len,
            null_mut(),
            expected_name.as_ptr(),
            bio.as_ptr(),
            Some(cb),
            userdata,
        );
        (found == 1, OpensslBytes::from_raw(der, len as usize))
    });
    drop(mark);
    found.then(|| parse(der.as_deref().unwrap_or_default()))?
}
