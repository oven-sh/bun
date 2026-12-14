//! Certificates and SPKAC.

use core::ffi::{c_char, c_int, c_uint, c_ulong, c_void};
use core::ptr::{NonNull, null, null_mut};

use bun_core::RacyBytes;

use crate::asn1::checked_nid;
use crate::bio::{read_with_passphrase, write_bio};
use crate::boringssl::{
    ASN1_STRING, X509_ALGOR_get0, X509_digest, X509_get_signature_nid, X509_get0_signature,
    i2d_X509, ossl_ssize_t, sk_num, sk_value,
};
use crate::{
    ASN1_OBJECT, ASN1_STRING_to_UTF8, BIGNUM, BIO, BioBytes, DigestBytes, EVP_MD, EVP_PKEY,
    GENERAL_NAME, MemBio, OpensslBytes, OwnedBignum, OwnedEvpPkey, OwnedX509, X509, X509_NAME,
    X509_NAME_ENTRY, X509_NAME_ENTRY_get_data, X509_NAME_get_entry, X509_get_ext,
    X509_get_ext_by_NID, X509_get_subject_name, X509V3_EXT_d2i, pem_password_cb,
};

pub const EXFLAG_BCONS: u32 = 0x1;
const X509_V_OK: c_int = 0;
const NID_ext_key_usage: c_int = 126;
const NID_info_access: c_int = 177;
const GEN_OTHERNAME: c_int = 0;
const GEN_EMAIL: c_int = 1;
pub(crate) const GEN_DNS: c_int = 2;
const GEN_X400: c_int = 3;
const GEN_DIRNAME: c_int = 4;
pub(crate) const GEN_URI: c_int = 6;
pub(crate) const GEN_IPADD: c_int = 7;
const GEN_RID: c_int = 8;

bun_opaque::opaque_handle! {
    /// `STACK_OF(ACCESS_DESCRIPTION)`
    pub struct AUTHORITY_INFO_ACCESS;
    /// `STACK_OF(ASN1_OBJECT)`
    pub struct EXTENDED_KEY_USAGE;
}

bun_opaque::owned_handle! {
    pub OwnedAuthorityInfoAccess(AUTHORITY_INFO_ACCESS) => AUTHORITY_INFO_ACCESS_free;
    pub OwnedExtendedKeyUsage(EXTENDED_KEY_USAGE) => EXTENDED_KEY_USAGE_free;
    pub OwnedNetscapeSpki(NETSCAPE_SPKI) => NETSCAPE_SPKI_free;
}

#[repr(C)]
struct ACCESS_DESCRIPTION<'a> {
    method: &'a ASN1_OBJECT,
    location: &'a GENERAL_NAME,
}

/// `struct Netscape_spki_st`
#[repr(C)]
pub struct NETSCAPE_SPKI {
    spkac: *const NETSCAPE_SPKAC,
    sig_algor: *const c_void,
    signature: *const ASN1_STRING,
}

#[repr(C)]
struct NETSCAPE_SPKAC {
    pubkey: *mut c_void,
    challenge: *mut ASN1_STRING,
}

bun_opaque::assert_ffi_layout!(ACCESS_DESCRIPTION<'_>, 16, 8; method @ 0, location @ 8);
bun_opaque::assert_ffi_layout!(ASN1_STRING, 24, 8; length @ 0, r#type @ 4, data @ 8);
bun_opaque::assert_ffi_layout!(GENERAL_NAME, 16, 8; name_type @ 0, d @ 8);
bun_opaque::assert_ffi_layout!(NETSCAPE_SPKI, 24, 8; spkac @ 0);
bun_opaque::assert_ffi_layout!(NETSCAPE_SPKAC, 16, 8; challenge @ 8);

unsafe extern "C" {
    fn PEM_read_bio_X509(
        bio: *mut BIO,
        out: *mut *mut X509,
        cb: pem_password_cb,
        userdata: *mut c_void,
    ) -> Option<OwnedX509>;
    fn PEM_read_bio_X509_AUX(
        bio: *mut BIO,
        out: *mut *mut X509,
        cb: pem_password_cb,
        userdata: *mut c_void,
    ) -> Option<OwnedX509>;
    safe fn PEM_write_bio_X509(bio: &BIO, x509: &X509) -> c_int;
    safe fn X509_get_issuer_name(x509: &X509) -> &X509_NAME;
    safe fn X509_get0_notBefore(x509: &X509) -> *const ASN1_STRING;
    safe fn X509_get0_notAfter(x509: &X509) -> *const ASN1_STRING;
    safe fn X509_get0_serialNumber(x509: &X509) -> *const ASN1_STRING;
    safe fn X509_get0_pubkey(x509: &X509) -> Option<&EVP_PKEY>;
    fn X509_get_ext_d2i(
        x509: &X509,
        nid: c_int,
        out_critical: *mut c_int,
        out_idx: *mut c_int,
    ) -> *mut c_void;
    safe fn X509_check_ca(x509: &X509) -> c_int;
    safe fn X509_get_extension_flags(x509: &X509) -> u32;
    safe fn X509_check_issued(issuer: &X509, subject: &X509) -> c_int;
    safe fn X509_check_private_key(x509: &X509, pkey: &EVP_PKEY) -> c_int;
    safe fn X509_verify(x509: &X509, pkey: &EVP_PKEY) -> c_int;
    fn X509_check_email(x509: &X509, chk: *const c_char, chklen: usize, flags: c_uint) -> c_int;
    fn X509_check_ip(x509: &X509, chk: *const u8, chklen: usize, flags: c_uint) -> c_int;
    fn ASN1_STRING_print_ex(bio: *mut BIO, string: *const ASN1_STRING, flags: c_ulong) -> c_int;
    safe fn X509_NAME_entry_count(name: &X509_NAME) -> c_int;
    safe fn X509_NAME_ENTRY_get_object(entry: &X509_NAME_ENTRY) -> &ASN1_OBJECT;
    safe fn X509_NAME_ENTRY_set(entry: &X509_NAME_ENTRY) -> c_int;
    fn ASN1_TIME_print(bio: &BIO, time: *const ASN1_STRING) -> c_int;
    fn ASN1_TIME_to_posix(time: *const ASN1_STRING, out: &mut i64) -> c_int;
    fn ASN1_INTEGER_to_BN(integer: *const ASN1_STRING, bn: *mut BIGNUM) -> Option<OwnedBignum>;
    fn AUTHORITY_INFO_ACCESS_free(aia: *mut AUTHORITY_INFO_ACCESS);
    fn EXTENDED_KEY_USAGE_free(eku: *mut EXTENDED_KEY_USAGE);
    fn NETSCAPE_SPKI_b64_decode(str: *const c_char, len: ossl_ssize_t)
    -> Option<OwnedNetscapeSpki>;
    fn NETSCAPE_SPKI_free(spki: *mut NETSCAPE_SPKI);
    safe fn NETSCAPE_SPKI_get_pubkey(spki: &NETSCAPE_SPKI) -> Option<OwnedEvpPkey>;
    safe fn NETSCAPE_SPKI_verify(spki: &NETSCAPE_SPKI, pkey: &EVP_PKEY) -> c_int;
}

impl X509_NAME {
    pub fn entries(&self) -> impl DoubleEndedIterator<Item = &X509_NAME_ENTRY> {
        // SAFETY: the name owns its entries.
        (0..X509_NAME_entry_count(self))
            .filter_map(|index| unsafe { X509_NAME_get_entry(self, index).as_ref() })
    }
}

impl X509_NAME_ENTRY {
    pub fn object(&self) -> &ASN1_OBJECT {
        X509_NAME_ENTRY_get_object(self)
    }

    /// `X509_NAME_ENTRY_set`
    pub fn rdn_index(&self) -> c_int {
        X509_NAME_ENTRY_set(self)
    }

    pub fn print_value(&self, out: &mut BioBytes, flags: c_ulong) -> Option<()> {
        // SAFETY: the entry owns the string, which is only read.
        let len = unsafe {
            ASN1_STRING_print_ex(out.as_mut_ptr(), X509_NAME_ENTRY_get_data(self), flags)
        };
        (len >= 0).then_some(())
    }

    /// The tag, and the contents.
    pub fn value(&self) -> (c_int, &[u8]) {
        // SAFETY: the entry owns the string.
        let value = unsafe { &*X509_NAME_ENTRY_get_data(self) };
        (value.r#type, value.as_bytes())
    }
}

pub enum GeneralName<'a> {
    OtherName,
    Email(&'a [u8]),
    Dns(&'a [u8]),
    X400,
    Directory(&'a X509_NAME),
    EdiParty,
    Uri(&'a [u8]),
    Ip(&'a [u8]),
    RegisteredId(&'a ASN1_OBJECT),
}

impl GENERAL_NAME {
    pub fn value(&self) -> GeneralName<'_> {
        // SAFETY: only BoringSSL makes one, by parsing it. The type tells the member, which the name owns.
        unsafe {
            match self.name_type {
                GEN_OTHERNAME => GeneralName::OtherName,
                GEN_EMAIL => GeneralName::Email((*self.d.rfc822Name).as_bytes()),
                GEN_DNS => GeneralName::Dns((*self.d.dNSName).as_bytes()),
                GEN_X400 => GeneralName::X400,
                GEN_DIRNAME => GeneralName::Directory(&*self.d.directoryName),
                GEN_URI => GeneralName::Uri((*self.d.uniformResourceIdentifier).as_bytes()),
                GEN_IPADD => GeneralName::Ip((*self.d.iPAddress).as_bytes()),
                GEN_RID => GeneralName::RegisteredId(&*self.d.registeredID),
                // `GEN_EDIPARTY`
                _ => GeneralName::EdiParty,
            }
        }
    }
}

impl AUTHORITY_INFO_ACCESS {
    /// Methods and locations.
    pub fn iter(&self) -> impl Iterator<Item = (&ASN1_OBJECT, &GENERAL_NAME)> {
        let stack = self.as_mut_ptr().cast();
        // SAFETY: it is a stack that owns such elements.
        (0..unsafe { sk_num(stack) }).map(move |index| unsafe {
            let description = &*sk_value(stack, index).cast::<ACCESS_DESCRIPTION<'_>>();
            (description.method, description.location)
        })
    }
}

impl EXTENDED_KEY_USAGE {
    pub fn iter(&self) -> impl Iterator<Item = &ASN1_OBJECT> {
        let stack = self.as_mut_ptr().cast();
        // SAFETY: it is a stack that owns such elements.
        (0..unsafe { sk_num(stack) }).map(move |index| unsafe { &*sk_value(stack, index).cast() })
    }
}

/// Node's `NoPasswordCallback`.
const EMPTY_PASSPHRASE: Option<&[u8]> = Some(b"");

impl OwnedX509 {
    /// `PEM_read_bio_X509_AUX`
    pub fn from_pem(pem: RacyBytes<'_>) -> Option<Self> {
        let bio = MemBio::new(pem)?;
        // SAFETY: it takes its arguments like `PEM_read_bio_PrivateKey`.
        unsafe { read_with_passphrase(&bio, EMPTY_PASSPHRASE, PEM_read_bio_X509_AUX) }
    }

    /// Ends at the first failure, which is left in the error queue.
    pub fn iter_from_pem(pems: MemBio<'_>) -> impl Iterator<Item = Self> {
        core::iter::from_fn(move || {
            // SAFETY: it takes its arguments like `PEM_read_bio_PrivateKey`.
            unsafe { read_with_passphrase(&pems, EMPTY_PASSPHRASE, PEM_read_bio_X509) }
        })
    }
}

/// The result of `X509_check_{host,email,ip}`.
pub enum CheckMatch<T = ()> {
    Match(T),
    NoMatch,
    InvalidName,
    OperationFailed,
}

impl CheckMatch {
    fn from_result(result: c_int) -> Self {
        match result {
            1 => Self::Match(()),
            0 => Self::NoMatch,
            -2 => Self::InvalidName,
            _ => Self::OperationFailed,
        }
    }
}

#[derive(Clone, Copy)]
pub enum ValidityBound {
    NotBefore,
    NotAfter,
}

impl X509 {
    pub fn to_pem(&self) -> Option<BioBytes> {
        write_bio(self, PEM_write_bio_X509)
    }

    pub fn subject(&self) -> &X509_NAME {
        // SAFETY: it is a member of the certificate.
        unsafe { &*X509_get_subject_name(self) }
    }

    pub fn issuer(&self) -> &X509_NAME {
        X509_get_issuer_name(self)
    }

    fn time(&self, bound: ValidityBound) -> *const ASN1_STRING {
        match bound {
            ValidityBound::NotBefore => X509_get0_notBefore(self),
            ValidityBound::NotAfter => X509_get0_notAfter(self),
        }
    }

    /// `ASN1_TIME_print`, which prints `Bad time value` if it fails.
    pub fn print_time(&self, bound: ValidityBound) -> Option<BioBytes> {
        BioBytes::new_with(|bio| {
            // SAFETY: the time is a member of the certificate.
            unsafe { ASN1_TIME_print(bio, self.time(bound)) };
            true
        })
    }

    pub fn posix_time(&self, bound: ValidityBound) -> Option<i64> {
        let mut time = 0;
        // SAFETY: the time is a member of the certificate.
        (unsafe { ASN1_TIME_to_posix(self.time(bound), &mut time) } == 1).then_some(time)
    }

    pub fn serial_number(&self) -> Option<OwnedBignum> {
        // SAFETY: the number is a member of the certificate.
        unsafe { ASN1_INTEGER_to_BN(X509_get0_serialNumber(self), null_mut()) }
    }

    pub fn public_key(&self) -> Option<&EVP_PKEY> {
        X509_get0_pubkey(self)
    }

    pub fn signature_nid(&self) -> Option<c_int> {
        // SAFETY: it only reads the certificate.
        checked_nid(unsafe { X509_get_signature_nid(self) })
    }

    pub fn signature_algorithm(&self) -> &ASN1_OBJECT {
        let (mut algorithm, mut object) = (null(), null());
        // SAFETY: both are members of the certificate.
        unsafe {
            X509_get0_signature(null_mut(), &raw mut algorithm, self);
            X509_ALGOR_get0(&raw mut object, null_mut(), null_mut(), algorithm);
            &*object
        }
    }

    pub fn fingerprint(&self, md: &EVP_MD) -> Option<DigestBytes> {
        // SAFETY: it writes a digest and its length, or neither.
        let digest = unsafe {
            DigestBytes::new_with(|out, len| {
                X509_digest(self, md, out, len);
            })
        };
        digest.non_empty()
    }

    /// The first, if there are several.
    pub fn info_access(&self) -> Option<OwnedAuthorityInfoAccess> {
        // SAFETY: the certificate owns its extensions. There is none at a negative index.
        let access = unsafe {
            let extension = X509_get_ext(self, X509_get_ext_by_NID(self, NID_info_access, -1));
            X509V3_EXT_d2i(NonNull::new(extension)?.as_ptr())
        };
        NonNull::new(access.cast()).map(OwnedAuthorityInfoAccess)
    }

    /// `None` if there are several.
    pub fn extended_key_usage(&self) -> Option<OwnedExtendedKeyUsage> {
        // SAFETY: neither output is asked for.
        let usage = unsafe { X509_get_ext_d2i(self, NID_ext_key_usage, null_mut(), null_mut()) };
        NonNull::new(usage.cast()).map(OwnedExtendedKeyUsage)
    }

    pub fn extension_flags(&self) -> u32 {
        X509_get_extension_flags(self)
    }

    pub fn check_ca(&self) -> bool {
        X509_check_ca(self) == 1
    }

    /// `X509_check_issued`, which does not check the signature.
    pub fn is_issued_by(&self, issuer: &Self) -> bool {
        X509_check_issued(issuer, self) == X509_V_OK
    }

    pub fn check_private_key(&self, key: &EVP_PKEY) -> bool {
        X509_check_private_key(self, key) == 1
    }

    pub fn verify(&self, key: &EVP_PKEY) -> bool {
        X509_verify(self, key) == 1
    }

    pub fn check_email(&self, email: &[u8], flags: c_uint) -> CheckMatch {
        // SAFETY: BoringSSL reads `email.len()` bytes at most.
        let result = unsafe { X509_check_email(self, email.as_ptr().cast(), email.len(), flags) };
        CheckMatch::from_result(result)
    }

    pub fn check_ip(&self, octets: &[u8]) -> CheckMatch {
        // SAFETY: BoringSSL reads `octets.len()` bytes at most.
        CheckMatch::from_result(unsafe { X509_check_ip(self, octets.as_ptr(), octets.len(), 0) })
    }

    /// The length of [`to_der`](Self::to_der).
    pub fn der_len(&self) -> usize {
        // SAFETY: given null, it only measures.
        usize::try_from(unsafe { i2d_X509(self, null_mut()) }).unwrap_or(0)
    }
}

impl OwnedNetscapeSpki {
    pub fn from_base64(base64: RacyBytes<'_>) -> Option<Self> {
        // A length of 0 stands for `strlen`.
        if base64.is_empty() {
            return None;
        }
        // SAFETY: BoringSSL reads `base64.len()` bytes at most, whatever they are, and parses what it has decoded.
        unsafe { NETSCAPE_SPKI_b64_decode(base64.as_ptr().cast(), base64.len() as ossl_ssize_t) }
    }
}

impl NETSCAPE_SPKI {
    pub fn public_key(&self) -> Option<OwnedEvpPkey> {
        NETSCAPE_SPKI_get_pubkey(self)
    }

    pub fn verify(&self, key: &EVP_PKEY) -> bool {
        NETSCAPE_SPKI_verify(self, key) == 1
    }

    pub fn challenge(&self) -> Option<OpensslBytes> {
        let mut utf8 = null_mut();
        // SAFETY: it owns what `spkac` points to. The call allocates `len` bytes, or leaves `utf8` as it is.
        unsafe {
            let len = ASN1_STRING_to_UTF8(&raw mut utf8, (*self.spkac).challenge);
            OpensslBytes::from_raw(utf8, len as usize)
        }
    }
}
