//! What is in a certificate, or in a signed public key and challenge.

use core::ffi::{c_char, c_int, c_long, c_uint, c_ulong, c_void};
use core::ptr::{NonNull, null, null_mut};

use bun_core::{CStrRef, RacyBytes};

use crate::bio::with_passphrase;
use crate::boringssl::{
    ASN1_STRING, GEN_DNS, GEN_IPADD, GEN_URI, OBJ_obj2nid, X509_ALGOR_get0, X509_digest,
    X509_get_signature_nid, X509_get0_signature, ossl_ssize_t, stack_len, stack_value,
};
use crate::{
    ASN1_OBJECT, ASN1_STRING_to_UTF8, BIGNUM, BIO, BigNum, BioBytes, DigestBytes, EVP_MD, EVP_PKEY,
    GENERAL_NAME, MemBio, OpensslBytes, OwnedX509, PKey, X509, X509_NAME, X509_NAME_ENTRY,
    X509_NAME_ENTRY_get_data, X509_NAME_get_entry, X509_get_ext, X509_get_ext_by_NID,
    X509_get_subject_name, X509V3_EXT_d2i, asn1_string_st, pem_password_cb,
};

pub const ASN1_STRFLGS_ESC_2253: c_ulong = 1;
pub const ASN1_STRFLGS_ESC_CTRL: c_ulong = 2;
pub const ASN1_STRFLGS_UTF8_CONVERT: c_ulong = 0x10;
pub const ASN1_STRFLGS_DUMP_ALL: c_ulong = 0x80;
pub const ASN1_STRFLGS_DUMP_UNKNOWN: c_ulong = 0x100;
pub const ASN1_STRFLGS_DUMP_DER: c_ulong = 0x200;
pub const EXFLAG_BCONS: u32 = 0x1;
const NID_ext_key_usage: c_int = 126;
const NID_info_access: c_int = 177;
const GEN_OTHERNAME: c_int = 0;
const GEN_EMAIL: c_int = 1;
const GEN_X400: c_int = 3;
const GEN_DIRNAME: c_int = 4;
const GEN_RID: c_int = 8;

bun_opaque::opaque_handle! {
    /// `STACK_OF(ACCESS_DESCRIPTION)`
    pub struct AUTHORITY_INFO_ACCESS;
    /// `STACK_OF(ASN1_OBJECT)`
    pub struct EXTENDED_KEY_USAGE;
    /// `struct Netscape_spki_st`
    pub struct NETSCAPE_SPKI;
}

bun_opaque::owned_handle! {
    pub InfoAccess(AUTHORITY_INFO_ACCESS) => AUTHORITY_INFO_ACCESS_free;
    pub ExtendedKeyUsage(EXTENDED_KEY_USAGE) => EXTENDED_KEY_USAGE_free;
    pub OwnedSpkac(NETSCAPE_SPKI) => NETSCAPE_SPKI_free;
}

#[repr(C)]
struct ACCESS_DESCRIPTION<'a> {
    method: &'a ASN1_OBJECT,
    location: &'a GENERAL_NAME,
}

#[repr(C)]
struct NETSCAPE_SPKAC {
    pubkey: *mut c_void,
    challenge: *mut ASN1_STRING,
}

type ReadPem = unsafe extern "C" fn(
    *mut BIO,
    *mut *mut X509,
    pem_password_cb,
    *mut c_void,
) -> Option<OwnedX509>;

unsafe extern "C" {
    pub safe fn OBJ_nid2sn(nid: c_int) -> Option<CStrRef<'static>>;
    pub safe fn OBJ_nid2ln(nid: c_int) -> Option<CStrRef<'static>>;
    pub safe fn OBJ_sn2nid(short_name: CStrRef<'_>) -> c_int;
    safe fn OBJ_get0_data(obj: &ASN1_OBJECT) -> *const u8;
    safe fn OBJ_length(obj: &ASN1_OBJECT) -> usize;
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
    fn PEM_write_bio_X509(bio: *mut BIO, x509: &X509) -> c_int;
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
    pub safe fn X509_check_ca(x509: &X509) -> c_int;
    pub safe fn X509_get_extension_flags(x509: &X509) -> u32;
    pub safe fn X509_check_issued(issuer: &X509, subject: &X509) -> c_int;
    pub safe fn X509_check_private_key(x509: &X509, pkey: &EVP_PKEY) -> c_int;
    pub safe fn X509_verify(x509: &X509, pkey: &EVP_PKEY) -> c_int;
    fn X509_check_email(x509: &X509, chk: *const c_char, chklen: usize, flags: c_uint) -> c_int;
    fn X509_check_ip(x509: &X509, chk: *const u8, chklen: usize, flags: c_uint) -> c_int;
    fn ASN1_STRING_print_ex(bio: *mut BIO, string: *const ASN1_STRING, flags: c_ulong) -> c_int;
    safe fn X509_NAME_entry_count(name: &X509_NAME) -> c_int;
    safe fn X509_NAME_ENTRY_get_object(entry: &X509_NAME_ENTRY) -> &ASN1_OBJECT;
    safe fn X509_NAME_ENTRY_set(entry: &X509_NAME_ENTRY) -> c_int;
    fn ASN1_TIME_print(bio: *mut BIO, time: *const ASN1_STRING) -> c_int;
    fn ASN1_TIME_to_posix(time: *const ASN1_STRING, out: &mut i64) -> c_int;
    fn ASN1_INTEGER_to_BN(integer: *const ASN1_STRING, bn: *mut BIGNUM) -> Option<BigNum>;
    fn AUTHORITY_INFO_ACCESS_free(aia: *mut AUTHORITY_INFO_ACCESS);
    fn EXTENDED_KEY_USAGE_free(eku: *mut EXTENDED_KEY_USAGE);
    fn NETSCAPE_SPKI_b64_decode(str: *const c_char, len: ossl_ssize_t) -> Option<OwnedSpkac>;
    fn NETSCAPE_SPKI_free(spki: *mut NETSCAPE_SPKI);
    safe fn NETSCAPE_SPKI_get_pubkey(spki: &NETSCAPE_SPKI) -> Option<PKey>;
    safe fn NETSCAPE_SPKI_verify(spki: &NETSCAPE_SPKI, pkey: &EVP_PKEY) -> c_int;
}

impl ASN1_OBJECT {
    pub fn nid(&self) -> c_int {
        // SAFETY: it only reads the object.
        unsafe { OBJ_obj2nid(self) }
    }

    /// Without the tag and the length.
    pub fn der(&self) -> &[u8] {
        // SAFETY: the object owns them.
        unsafe { bun_core::ffi::slice(OBJ_get0_data(self), OBJ_length(self)) }
    }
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

    /// The index of the relative distinguished name that it is an attribute of.
    pub fn set(&self) -> c_int {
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
        unsafe {
            let value = &*X509_NAME_ENTRY_get_data(self);
            let contents = bun_core::ffi::slice(value.data, value.length as usize);
            (value.r#type, contents)
        }
    }
}

pub enum GeneralName<'a> {
    Other,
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
            let bytes = |string: *const asn1_string_st| {
                bun_core::ffi::slice((*string).data, (*string).length as usize)
            };
            match self.name_type {
                GEN_OTHERNAME => GeneralName::Other,
                GEN_EMAIL => GeneralName::Email(bytes(self.d.rfc822Name)),
                GEN_DNS => GeneralName::Dns(bytes(self.d.dNSName)),
                GEN_X400 => GeneralName::X400,
                GEN_DIRNAME => GeneralName::Directory(&*self.d.directoryName),
                GEN_URI => GeneralName::Uri(bytes(self.d.uniformResourceIdentifier)),
                GEN_IPADD => GeneralName::Ip(bytes(self.d.iPAddress)),
                GEN_RID => GeneralName::RegisteredId(&*self.d.registeredID),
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
        (0..unsafe { stack_len(stack) }).map(move |index| unsafe {
            let description = &*stack_value(stack, index).cast::<ACCESS_DESCRIPTION<'_>>();
            (description.method, description.location)
        })
    }
}

impl EXTENDED_KEY_USAGE {
    pub fn iter(&self) -> impl Iterator<Item = &ASN1_OBJECT> {
        let stack = self.as_mut_ptr().cast();
        // SAFETY: it is a stack that owns such elements.
        (0..unsafe { stack_len(stack) })
            .map(move |index| unsafe { &*stack_value(stack, index).cast() })
    }
}

fn read_pem(bio: &MemBio<'_>, read: ReadPem) -> Option<OwnedX509> {
    // SAFETY: it reads from `bio`, and keeps nothing.
    with_passphrase(Some(b""), |cb, user| unsafe {
        read(bio.as_ptr(), null_mut(), cb, user)
    })
}

impl OwnedX509 {
    /// `PEM_read_bio_X509_AUX`
    pub fn read_pem(pem: RacyBytes<'_>) -> Option<Self> {
        read_pem(&MemBio::new(pem)?, PEM_read_bio_X509_AUX)
    }

    /// The error queue tells why it ends.
    pub fn read_pems(pems: MemBio<'_>) -> impl Iterator<Item = Self> {
        core::iter::from_fn(move || read_pem(&pems, PEM_read_bio_X509))
    }
}

#[derive(Clone, Copy)]
pub enum Validity {
    NotBefore,
    NotAfter,
}

impl X509 {
    pub fn to_pem(&self) -> Option<BioBytes> {
        // SAFETY: it writes to `bio`.
        BioBytes::collect(|bio| unsafe { PEM_write_bio_X509(bio, self) == 1 })
    }

    pub fn subject(&self) -> &X509_NAME {
        // SAFETY: it is a member of the certificate.
        unsafe { &*X509_get_subject_name(self) }
    }

    pub fn issuer(&self) -> &X509_NAME {
        X509_get_issuer_name(self)
    }

    fn time(&self, which: Validity) -> *const ASN1_STRING {
        match which {
            Validity::NotBefore => X509_get0_notBefore(self),
            Validity::NotAfter => X509_get0_notAfter(self),
        }
    }

    /// `Bad time value` if it is one.
    pub fn print_time(&self, which: Validity) -> Option<BioBytes> {
        BioBytes::collect(|bio| {
            // SAFETY: the time is a member of the certificate.
            unsafe { ASN1_TIME_print(bio, self.time(which)) };
            true
        })
    }

    pub fn posix_time(&self, which: Validity) -> Option<i64> {
        let mut time = 0;
        // SAFETY: the time is a member of the certificate.
        (unsafe { ASN1_TIME_to_posix(self.time(which), &mut time) } == 1).then_some(time)
    }

    pub fn serial_number(&self) -> Option<BigNum> {
        // SAFETY: the number is a member of the certificate.
        unsafe { ASN1_INTEGER_to_BN(X509_get0_serialNumber(self), null_mut()) }
    }

    pub fn public_key(&self) -> Option<&EVP_PKEY> {
        X509_get0_pubkey(self)
    }

    pub fn signature_nid(&self) -> c_int {
        // SAFETY: it only reads the certificate.
        unsafe { X509_get_signature_nid(self) }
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
            DigestBytes::new(|out, len| {
                X509_digest(self, md, out, len);
            })
        };
        (!digest.is_empty()).then_some(digest)
    }

    pub fn info_access(&self) -> Option<InfoAccess> {
        // SAFETY: the certificate owns its extensions. There is none at a negative index.
        let access = unsafe {
            let extension = X509_get_ext(self, X509_get_ext_by_NID(self, NID_info_access, -1));
            X509V3_EXT_d2i(NonNull::new(extension)?.as_ptr())
        };
        NonNull::new(access.cast()).map(InfoAccess)
    }

    pub fn extended_key_usage(&self) -> Option<ExtendedKeyUsage> {
        // SAFETY: neither output is asked for.
        let usage = unsafe { X509_get_ext_d2i(self, NID_ext_key_usage, null_mut(), null_mut()) };
        NonNull::new(usage.cast()).map(ExtendedKeyUsage)
    }

    /// `X509_check_email`
    pub fn check_email(&self, email: &[u8], flags: c_uint) -> c_int {
        // SAFETY: BoringSSL reads `email.len()` bytes at most.
        unsafe { X509_check_email(self, email.as_ptr().cast(), email.len(), flags) }
    }

    /// `X509_check_ip`
    pub fn check_ip(&self, octets: &[u8], flags: c_uint) -> c_int {
        // SAFETY: BoringSSL reads `octets.len()` bytes at most.
        unsafe { X509_check_ip(self, octets.as_ptr(), octets.len(), flags) }
    }

    /// The length of [`to_der`](Self::to_der).
    pub fn der_len(&self) -> usize {
        // SAFETY: given null, it only measures.
        let len = unsafe { crate::boringssl::i2d_X509(self, null_mut()) };
        c_long::from(len).try_into().unwrap_or(0)
    }
}

impl OwnedSpkac {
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
    pub fn public_key(&self) -> Option<PKey> {
        NETSCAPE_SPKI_get_pubkey(self)
    }

    pub fn verify(&self, key: &EVP_PKEY) -> bool {
        NETSCAPE_SPKI_verify(self, key) == 1
    }

    pub fn challenge(&self) -> Option<OpensslBytes> {
        let mut utf8 = null_mut();
        // SAFETY: the first member points to a `NETSCAPE_SPKAC`, which it owns. The call allocates `len` bytes, or leaves
        // `utf8` as it is.
        unsafe {
            let challenge = (**self.as_mut_ptr().cast::<*const NETSCAPE_SPKAC>()).challenge;
            let len = ASN1_STRING_to_UTF8(&raw mut utf8, challenge);
            OpensslBytes::from_raw(utf8, len as usize)
        }
    }
}
